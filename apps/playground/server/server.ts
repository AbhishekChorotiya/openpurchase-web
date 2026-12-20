// The playground's merchant server: serves the page, the mock backend, and the /api/* merchant routes.
// SECURITY: secret keys stay in this process; the page only gets publishable keys.
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { fileURLToPath } from "node:url";

import express from "express";
import { createServer } from "vite";
import * as z from "zod/mini";

import { PLAYGROUND_ORIGIN, PM_SESSION_PREFIX } from "./playground-constants.ts";
import {
  MOCK_PROFILE_ID,
  MOCK_PUBLISHABLE_KEY,
  MOCK_SECRET_KEY,
  mockBackend,
} from "./mock-backend.ts";

interface Backend {
  readonly serverUrl: string;
  readonly publishableKey: string;
  readonly secretKey: string;
  readonly profileId: string;
}

const createPaymentRequest = z.looseObject({
  backend: z.optional(z.string()),
  scenario: z.optional(z.string()),
  amount: z.optional(z.number()),
  currency: z.optional(z.string()),
  authenticationType: z.optional(z.string()),
  customerId: z.optional(z.string()),
  sessionExpiry: z.optional(z.number()),
  // Mock only: the merchant's server confirms the payment before the session opens (for `handleNextAction`).
  serverConfirm: z.optional(z.boolean()),
});
type CreatePaymentRequest = z.output<typeof createPaymentRequest>;

const createSessionRequest = z.looseObject({
  backend: z.optional(z.string()),
  storageType: z.optional(z.enum(["persistent", "volatile"])),
  expiresIn: z.optional(z.number()),
  customerId: z.optional(z.string()),
  // Mock only: which list of required fields the session serves.
  scenario: z.optional(z.string()),
});

const createdSession = z.looseObject({
  id: z.optional(z.unknown()),
  sdk_authorization: z.optional(z.unknown()),
  expires_at: z.optional(z.unknown()),
});

const createdPayment = z.looseObject({
  payment_id: z.optional(z.unknown()),
  client_secret: z.optional(z.unknown()),
  status: z.optional(z.unknown()),
  amount: z.optional(z.unknown()),
  currency: z.optional(z.unknown()),
});

const savedCards = z.looseObject({ customer_payment_methods: z.optional(z.array(z.unknown())) });

const seedCustomerId = "playground_customer";
const SEED_AMOUNT = 100;
const SEED_CURRENCY = "USD";
// Sandbox test card, as in capture.ts.
const seedCard = {
  card_number: "4242424242424242", // gitleaks:allow
  card_exp_month: "12",
  card_exp_year: "2030",
  card_holder_name: "Test Customer",
  card_cvc: "123",
};

const origin = PLAYGROUND_ORIGIN;
const port = Number(new URL(origin).port);
// HTTPS dev mode (`pnpm dev:https`): the same app served over TLS from the cert and key the wrapper script points at.
const { OP_TLS_CERT_FILE, OP_TLS_KEY_FILE } = process.env;
const createAppServer =
  OP_TLS_CERT_FILE && OP_TLS_KEY_FILE
    ? (handler: express.Express) =>
        createHttpsServer(
          { cert: readFileSync(OP_TLS_CERT_FILE), key: readFileSync(OP_TLS_KEY_FILE) },
          handler,
        )
    : (handler: express.Express) => createHttpServer(handler);
const root = fileURLToPath(new URL("..", import.meta.url));

try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // No .env: the mock backend only.
}

const backends = new Map<string, Backend>([
  [
    "mock",
    {
      serverUrl: origin,
      publishableKey: MOCK_PUBLISHABLE_KEY,
      secretKey: MOCK_SECRET_KEY,
      profileId: MOCK_PROFILE_ID,
    },
  ],
]);
const {
  HYPERSWITCH_PUBLISHABLE_KEY: publishableKey,
  HYPERSWITCH_SECRET_KEY: secretKey,
  PROFILE_ID: profileId,
  HYPERSWITCH_SERVER_URL: serverUrl = "https://sandbox.hyperswitch.io",
} = process.env;
if (publishableKey && secretKey && profileId) {
  backends.set("sandbox", { serverUrl, publishableKey, secretKey, profileId });
}

function jsonError(res: express.Response, status: number, message: string): void {
  res.status(status).json({ error: { message } });
}

function backendHeaders(backend: Backend): Record<string, string> {
  return { "Content-Type": "application/json", "api-key": backend.secretKey };
}

// No billing or shipping address: the SDK collects them as required fields (M2 form builder).
function createPaymentBody(input: CreatePaymentRequest, backend: Backend, name: string): string {
  return JSON.stringify({
    amount: input.amount,
    currency: input.currency,
    confirm: false,
    profile_id: backend.profileId,
    authentication_type: input.authenticationType,
    customer_id: input.customerId === "" ? undefined : input.customerId,
    session_expiry: input.sessionExpiry,
    metadata: name === "mock" ? { mock_scenario: input.scenario } : undefined,
    return_url: `${origin}/`,
  });
}

function seedPaymentBody(backend: Backend, userAgent: string): string {
  return JSON.stringify({
    amount: SEED_AMOUNT,
    currency: SEED_CURRENCY,
    confirm: true,
    profile_id: backend.profileId,
    customer_id: seedCustomerId,
    setup_future_usage: "on_session",
    customer_acceptance: {
      acceptance_type: "online",
      online: { ip_address: "127.0.0.1", user_agent: userAgent },
    },
    payment_method: "card",
    payment_method_type: "credit",
    payment_method_data: { card: seedCard },
    capture_method: "automatic",
    return_url: `${origin}/`,
    description: "OpenPurchase playground",
  });
}

async function countSavedCards(backend: Backend): Promise<number> {
  const listed = await fetch(`${backend.serverUrl}/customers/${seedCustomerId}/payment_methods`, {
    headers: backendHeaders(backend),
  });
  if (!listed.ok) {
    return 0;
  }
  const { customer_payment_methods: saved = [] } = savedCards.parse(await listed.json());
  return saved.length;
}

const app = express();
const server = createAppServer(app);

app.get("/api/backends", (req, res) => {
  const list = [...backends].map(([name, backend]) => [
    name,
    { publishableKey: backend.publishableKey, apiBaseUrl: backend.serverUrl },
  ]);
  res.json(Object.fromEntries(list));
});

app.post("/api/payments", express.json(), async (req, res) => {
  const parsedInput = createPaymentRequest.safeParse(req.body ?? {});
  if (!parsedInput.success) {
    jsonError(res, 400, "the request body has the wrong shape");
    return;
  }
  const input = parsedInput.data;
  const name = input.backend ?? "mock";
  const backend = backends.get(name);
  if (backend === undefined) {
    jsonError(res, 400, `backend not available: ${name}`);
    return;
  }
  const response = await fetch(`${backend.serverUrl}/payments`, {
    method: "POST",
    headers: backendHeaders(backend),
    body: createPaymentBody(input, backend, name),
  });
  const payment = createdPayment.parse(await response.json());
  if (!response.ok) {
    res.status(response.status).json(payment);
    return;
  }
  if (input.serverConfirm === true && name === "mock") {
    const confirmed = await fetch(
      `${backend.serverUrl}/payments/${encodeURIComponent(String(payment.payment_id))}/mock/server-confirm`,
      { method: "POST", headers: backendHeaders(backend) },
    );
    if (!confirmed.ok) {
      jsonError(res, confirmed.status, "the mock server-side confirm failed");
      return;
    }
  }
  res.json({
    paymentId: payment.payment_id,
    clientSecret: payment.client_secret,
    status: payment.status,
    amount: payment.amount,
    currency: payment.currency,
    publishableKey: backend.publishableKey,
    apiBaseUrl: backend.serverUrl,
  });
});

// A v2 payment-method session, created with the secret key: the merchant page gets its `sdkAuthorization` and nothing else
// (the session's own client secret stays here, as the token carries it to the SDK).
app.post("/api/payment-method-sessions", express.json(), async (req, res) => {
  const parsedInput = createSessionRequest.safeParse(req.body ?? {});
  if (!parsedInput.success) {
    jsonError(res, 400, "the request body has the wrong shape");
    return;
  }
  const input = parsedInput.data;
  const name = input.backend ?? "mock";
  const backend = backends.get(name);
  if (backend === undefined) {
    jsonError(res, 400, `backend not available: ${name}`);
    return;
  }
  const response = await fetch(
    `${backend.serverUrl}/${PM_SESSION_PREFIX}/payment-method-sessions`,
    {
      method: "POST",
      headers: { ...backendHeaders(backend), "X-Profile-Id": backend.profileId },
      body: JSON.stringify({
        storage_type: input.storageType ?? "persistent",
        expires_in: input.expiresIn,
        customer_id: input.customerId === "" ? undefined : input.customerId,
        mock_scenario: name === "mock" ? input.scenario : undefined,
      }),
    },
  );
  const session = createdSession.parse(await response.json());
  const token = session.sdk_authorization;
  if (!response.ok || typeof token !== "string") {
    jsonError(
      res,
      response.ok ? 502 : response.status,
      "the payment-method session was not created",
    );
    return;
  }
  res.json({
    sessionId: session.id,
    sdkAuthorization: token,
    expiresAt: session.expires_at,
    publishableKey: backend.publishableKey,
    apiBaseUrl: backend.serverUrl,
  });
});

// Seeds one saved card for the playground customer, using capture.ts's ensureSavedCard() recipe.
// SECURITY: sandbox only (the mock has its own saved-card fixtures); no config or upstream body reaches the log.
app.post("/api/saved-card/seed", async (req, res) => {
  // SECURITY: only the playground page may trigger this; another site open in the browser cannot.
  const requestOrigin = req.headers.origin;
  if (requestOrigin !== undefined && requestOrigin !== origin) {
    jsonError(res, 403, "cross-origin request refused");
    return;
  }
  const backend = backends.get("sandbox");
  if (backend === undefined) {
    jsonError(res, 400, "the sandbox backend is not configured");
    return;
  }
  const savedCount = await countSavedCards(backend);
  if (savedCount > 0) {
    res.json({ seeded: false, savedCount });
    return;
  }
  const response = await fetch(`${backend.serverUrl}/payments`, {
    method: "POST",
    headers: backendHeaders(backend),
    body: seedPaymentBody(backend, req.get("user-agent") ?? "playground"),
  });
  if (!response.ok) {
    jsonError(res, 502, `seeding failed: ${response.status}`);
    return;
  }
  res.json({ seeded: true });
});

app.use(mockBackend());

if (process.argv.includes("--prod")) {
  app.use(express.static(fileURLToPath(new URL("../dist", import.meta.url))));
} else {
  // HMR rides the app server, so it is wss:// when the page is https.
  const vite = await createServer({ root, server: { middlewareMode: true, ws: { server } } });
  app.use(vite.middlewares);
}

// The mock ACS and 3DS method pages are served from this loopback host: another origin than `localhost`.
createAppServer(app).listen(port, "127.0.0.1");
server.listen(port, "localhost", () => {
  const names = [...backends.keys()].join(", ");
  console.log(`playground: ${origin} (backends: ${names})`);
});

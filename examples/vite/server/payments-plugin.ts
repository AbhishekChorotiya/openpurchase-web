// Dev-only merchant route: POST /api/payments creates a payment on the playground's mock backend.
// SECURITY: the mock secret key stays in this process; only the client secret reaches the page.
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Plugin } from "vite";

import { APP_ORIGIN, LOCAL_MOCK_API } from "../src/dev-config.ts";

// Public test value, copied from apps/playground/server/playground-constants.ts.
const MOCK_SECRET_KEY = "snd_mockPlaygroundSecretKey0001"; // gitleaks:allow
const MOCK_PROFILE_ID = "pro_mockPlayground0001";
// The amount and currency the mock's wallet session tokens record for the payment element's scenarios: a wallet whose
// sheet total differs from the charge is unavailable.
const AMOUNT = 1000;
const CURRENCY = "EUR";
const CUSTOMER_ID = "example_customer";
const MAX_BODY_BYTES = 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** A property of a parsed JSON body; undefined when the body is not an object. */
function field(body: unknown, key: string): unknown {
  return typeof body === "object" && body !== null ? Reflect.get(body, key) : undefined;
}

async function readScenario(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    if (!Buffer.isBuffer(part)) return undefined;
    size += part.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(part);
  }
  if (size === 0) return "cards";
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof body !== "object" || body === null) return undefined;
    const scenario = field(body, "scenario");
    if (scenario === undefined) return "cards";
    // The mock refuses a name it does not know.
    return typeof scenario === "string" ? scenario : undefined;
  } catch {
    return undefined;
  }
}

async function createPayment(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    send(res, 405, { error: "method not allowed" });
    return;
  }
  // SECURITY: only this page may create payments; another site open in the browser cannot.
  if (req.headers.origin !== APP_ORIGIN) {
    send(res, 403, { error: "cross-origin request" });
    return;
  }
  const scenario = await readScenario(req);
  if (scenario === undefined) {
    send(res, 400, { error: "invalid request" });
    return;
  }
  const upstream = await fetch(`${LOCAL_MOCK_API}/payments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": MOCK_SECRET_KEY },
    // No billing or shipping address: the SDK collects them as required fields (M2 form builder).
    body: JSON.stringify({
      amount: AMOUNT,
      currency: CURRENCY,
      confirm: false,
      profile_id: MOCK_PROFILE_ID,
      customer_id: CUSTOMER_ID,
      metadata: { mock_scenario: scenario },
      return_url: `${APP_ORIGIN}/return`,
    }),
  });
  if (!upstream.ok) {
    send(res, 502, { error: "the mock backend refused the payment" });
    return;
  }
  const clientSecret = field(await upstream.json(), "client_secret");
  if (typeof clientSecret !== "string") {
    send(res, 502, { error: "no client secret" });
    return;
  }
  send(res, 200, { clientSecret });
}

export function paymentsPlugin(): Plugin {
  return {
    name: "example-payments",
    configureServer(server) {
      // The return page URL carries the client secret: no Referer leaves it and nothing is cached.
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] === "/return") {
          res.setHeader("Referrer-Policy", "no-referrer");
          res.setHeader("Cache-Control", "no-store");
          // Vite's HTML middleware sets its own Cache-Control later; the page must not be cached at all.
          const writeHead: unknown = Reflect.get(res, "writeHead");
          if (typeof writeHead === "function") {
            Object.defineProperty(res, "writeHead", {
              value: (...args: unknown[]): unknown => {
                res.setHeader("Cache-Control", "no-store");
                return Reflect.apply(writeHead, res, args);
              },
              writable: true,
              configurable: true,
              enumerable: true,
            });
          }
        }
        next();
      });
      server.middlewares.use("/api/payments", (req, res) => {
        createPayment(req, res).catch(() => {
          send(res, 502, { error: "the mock backend is not reachable (start the playground)" });
        });
      });
    },
  };
}

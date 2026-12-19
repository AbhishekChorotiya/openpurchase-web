// Records real sandbox responses as the mock backend's fixtures (see README.md "Recording the fixtures again").
// SECURITY: fixtures are committed; real keys, ids and secrets are scrubbed to mock placeholders.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

import * as z from "zod/mini";

import type { Recorded } from "./mock-backend/mock-store.ts";
import {
  MOCK_MERCHANT_ID,
  MOCK_ORGANIZATION_ID,
  MOCK_PROFILE_ID,
  MOCK_PUBLISHABLE_KEY,
  SDK_ORIGIN,
} from "./playground-constants.ts";

process.loadEnvFile(new URL("../.env", import.meta.url));
const {
  HYPERSWITCH_PUBLISHABLE_KEY: publishableKey = "",
  HYPERSWITCH_SECRET_KEY: secretKey = "",
  PROFILE_ID: profileId = "",
  HYPERSWITCH_SERVER_URL: serverUrl = "https://sandbox.hyperswitch.io",
} = process.env;
if (!publishableKey || !secretKey || !profileId) throw new Error("fill in apps/playground/.env");

const safariUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";

const browserHeaders = {
  "User-Agent": safariUserAgent,
  Origin: SDK_ORIGIN,
  Referer: `${SDK_ORIGIN}/`,
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9",
  "Content-Type": "application/json",
  "X-Client-Version": "0.0.0",
  "X-Client-Platform": "web",
  "X-Browser-Name": "Safari",
  "X-Browser-Version": "26.1",
  "X-Merchant-Domain": "localhost",
  "api-key": publishableKey,
};

const testCard = {
  card_number: "4242424242424242",
  card_exp_month: "12",
  card_exp_year: "2030",
  card_holder_name: "Test Customer",
  card_cvc: "123",
};
const customerId = "playground_customer";

const scenarios: Record<string, Record<string, unknown>> = {
  cards: { amount: 6540, currency: "USD", authentication_type: "no_three_ds" },
  "three-ds": { amount: 6540, currency: "USD", authentication_type: "three_ds" },
  customer: {
    amount: 6540,
    currency: "USD",
    customer_id: customerId,
    email: "customer@example.com",
  },
  eur: { amount: 1000, currency: "EUR" },
  succeeded: {
    amount: 6540,
    currency: "USD",
    confirm: true,
    payment_method: "card",
    payment_method_type: "credit",
    payment_method_data: { card: testCard },
  },
};

// Fields that identify accounts, connectors or cards, or expire; replaced with `mock_<field>`.
const placeholderKeys = new Set([
  "sdk_authorization",
  "merchant_connector_id",
  "connector_transaction_id",
  "connector_customer_id",
  "connector_mandate_id",
  "reference_id",
  "fingerprint",
  "card_fingerprint",
  "network_transaction_id",
  "payment_account_reference",
  "payment_method_id",
  "payment_token",
  "stripe:publishableKey",
  "merchant_id",
  "merchantSessionIdentifier",
  "merchantIdentifier",
  "merchant_identifier",
  "pspId",
  "operationalAnalyticsIdentifier",
  "signature",
  "nonce",
  "domainName",
  "session_token",
  "data_user_id_token",
  "client_token",
]);

const bodySchema = z.record(z.string(), z.unknown());

async function call(path: string, init?: RequestInit): Promise<Recorded> {
  const response = await fetch(`${serverUrl}${path}`, init);
  return { status: response.status, body: bodySchema.parse(await response.json()) };
}

// No billing or shipping address: the SDK collects them as required fields (M2 form builder).
async function createPayment(request: Record<string, unknown>): Promise<Recorded["body"]> {
  const { status, body } = await call("/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": secretKey },
    body: JSON.stringify({
      confirm: false,
      profile_id: profileId,
      capture_method: "automatic",
      return_url: "http://localhost:5252/",
      description: "OpenPurchase playground",
      ...request,
    }),
  });
  if (status !== 200) throw new Error(`create failed: ${status} ${JSON.stringify(body["error"])}`);
  return body;
}

async function ensureSavedCard(): Promise<void> {
  await createPayment({
    amount: 100,
    currency: "USD",
    confirm: true,
    customer_id: customerId,
    setup_future_usage: "on_session",
    customer_acceptance: {
      acceptance_type: "online",
      online: { ip_address: "127.0.0.1", user_agent: safariUserAgent },
    },
    payment_method: "card",
    payment_method_type: "credit",
    payment_method_data: { card: testCard },
  });
}

function scrub(value: unknown, replacements: Record<string, string>): unknown {
  let text = JSON.stringify(value, (key, item: unknown) =>
    placeholderKeys.has(key) && typeof item === "string" ? `mock_${key}` : item,
  );
  for (const [real, mock] of Object.entries(replacements)) text = text.replaceAll(real, mock);
  return JSON.parse(text);
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortDeep).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (typeof value !== "object" || value === null) return value;
  const object = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(object)
      .sort()
      .map((key) => [key, sortDeep(object[key])]),
  );
}

const write = (file: URL, value: unknown): void => {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const fixtures = new URL("./fixtures/", import.meta.url);

// The three browser calls the SDK makes about a payment, recorded under the fixture file names.
async function fetchResponses(
  paymentId: string,
  clientSecret: string,
  query: string,
): Promise<Record<string, Recorded>> {
  return {
    "session-tokens": await call("/payments/session_tokens", {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({
        payment_id: paymentId,
        client_secret: clientSecret,
        wallets: [],
      }),
    }),
    "payment-methods": await call(`/payments/${paymentId}/client${query}`, {
      headers: browserHeaders,
    }),
    payment: await call(`/payments/${paymentId}${query}`, { headers: browserHeaders }),
  };
}

// Real id -> mock placeholder, for every value that would identify the sandbox account or the payment.
function buildReplacements(
  name: string,
  payment: Recorded["body"],
  config: Recorded,
): Record<string, string> {
  const paymentId = payment.payment_id ?? "";
  const clientSecret = payment.client_secret ?? "";
  const mockPaymentId = `pay_mock_${name.replaceAll("-", "_")}`;
  return {
    [clientSecret]: `${mockPaymentId}_secret_MockSecret`,
    [paymentId]: mockPaymentId,
    [publishableKey]: MOCK_PUBLISHABLE_KEY,
    [profileId]: MOCK_PROFILE_ID,
    [payment.merchant_id ?? MOCK_MERCHANT_ID]: MOCK_MERCHANT_ID,
    [config.body.context_used?.organization_id ?? MOCK_ORGANIZATION_ID]: MOCK_ORGANIZATION_ID,
  };
}

// The SDK config is large and shared between scenarios: stored once, each scenario names its file.
function writeSdkConfig(
  folder: URL,
  config: Recorded,
  replacements: Record<string, string>,
  sdkConfigs: Map<string, string>,
): void {
  const configText = JSON.stringify(sortDeep(scrub(config, replacements)));
  if (!sdkConfigs.has(configText)) {
    const file = `sdk-config-${sdkConfigs.size + 1}.json`;
    sdkConfigs.set(configText, file);
    write(new URL(file, fixtures), JSON.parse(configText));
  }
  write(new URL("sdk-config.json", folder), { file: sdkConfigs.get(configText) });
}

async function captureScenario(
  name: string,
  request: Record<string, unknown>,
  sdkConfigs: Map<string, string>,
): Promise<void> {
  const payment = await createPayment(request);
  const paymentId = payment.payment_id ?? "";
  const clientSecret = payment.client_secret ?? "";
  const query = `?client_secret=${encodeURIComponent(clientSecret)}`;

  const responses = await fetchResponses(paymentId, clientSecret, query);
  const config = await call(`/v1/sdk/configs/web/sdk_config.json${query}`, {
    headers: browserHeaders,
  });

  const replacements = buildReplacements(name, payment, config);
  const folder = new URL(`${name}/`, fixtures);
  mkdirSync(folder, { recursive: true });
  for (const [file, response] of Object.entries(responses)) {
    write(new URL(`${file}.json`, folder), scrub(response, replacements));
  }
  writeSdkConfig(folder, config, replacements, sdkConfigs);
  console.log(`captured ${name}`);
}

rmSync(fixtures, { recursive: true, force: true });
await ensureSavedCard();

const sdkConfigs = new Map<string, string>();
for (const [name, request] of Object.entries(scenarios)) {
  await captureScenario(name, request, sdkConfigs);
}

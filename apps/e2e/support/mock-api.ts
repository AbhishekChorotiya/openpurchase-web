// Direct calls to the playground's mock backend (no browser): create a payment, confirm it, read E2.
// The keys are the mock's public test constants (apps/playground/server/playground-constants.ts), not credentials.
import type { APIRequestContext, APIResponse } from "@playwright/test";
import * as z from "zod/mini";

import type { MockScenario } from "./playground.js";

const MOCK_PUBLISHABLE_KEY = "pk_snd_0123456789abcdef0123456789abcdef"; // gitleaks:allow
const MOCK_SECRET_KEY = "snd_mockPlaygroundSecretKey0001"; // gitleaks:allow
const BACKEND = "http://localhost:5252";

export interface MockPayment {
  readonly id: string;
  readonly clientSecret: string;
}

const errorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const createdSchema = z.object({ payment_id: z.string(), client_secret: z.string() });
const sdkConfigSchema = z.object({
  payment_methods: z.array(
    z.looseObject({
      payment_method: z.string(),
      payment_method_types: z.array(
        z.looseObject({
          criteria_rules: z.array(z.looseObject({ eligible_connectors: z.array(z.string()) })),
        }),
      ),
    }),
  ),
  raw_configs: z.unknown(),
});
const statusSchema = z.object({ status: z.string() });

/** Creates a payment for the scenario the way the merchant server does (secret key, no billing, no shipping). */
export async function createMockPayment(
  request: APIRequestContext,
  scenario: MockScenario,
): Promise<MockPayment> {
  const response = await createRaw(request, { metadata: { mock_scenario: scenario } });
  const body = createdSchema.parse(await response.json());
  return { id: body.payment_id, clientSecret: body.client_secret };
}

/** POST /payments with any extra body fields; returns the raw response. */
export function createRaw(
  request: APIRequestContext,
  extra: Record<string, unknown>,
): Promise<APIResponse> {
  return request.post(`${BACKEND}/payments`, {
    headers: { "api-key": MOCK_SECRET_KEY },
    data: { amount: 6540, currency: "USD", ...extra },
  });
}

/** POST /payments/{id}/confirm with the card body the SDK sends plus `extra` (billing, email, payment_token...). */
export function confirmMockPayment(
  request: APIRequestContext,
  payment: MockPayment,
  extra: Record<string, unknown>,
): Promise<APIResponse> {
  const isSaved = "payment_token" in extra;
  return request.post(`${BACKEND}/payments/${payment.id}/confirm`, {
    headers: { "api-key": MOCK_PUBLISHABLE_KEY },
    data: {
      client_secret: payment.clientSecret,
      payment_method: "card",
      ...(!isSaved && { payment_method_data: { card: { card_number: "4242424242424242" } } }),
      ...extra,
    },
  });
}

/** GET /v1/sdk/configs/web/sdk_config.json (E2) for a payment. */
export async function readMockSdkConfig(
  request: APIRequestContext,
  payment: MockPayment,
): Promise<z.output<typeof sdkConfigSchema>> {
  const response = await request.get(`${BACKEND}/v1/sdk/configs/web/sdk_config.json`, {
    headers: { "api-key": MOCK_PUBLISHABLE_KEY },
    params: { client_secret: payment.clientSecret },
  });
  return sdkConfigSchema.parse(await response.json());
}

/** GET /payments/{id}. */
export async function retrieveMockPayment(
  request: APIRequestContext,
  payment: MockPayment,
): Promise<{ readonly status: string }> {
  const response = await request.get(`${BACKEND}/payments/${payment.id}`, {
    headers: { "api-key": MOCK_PUBLISHABLE_KEY },
    params: { client_secret: payment.clientSecret },
  });
  return statusSchema.parse(await response.json());
}

/** The `{error: {code, message}}` of a failed response. */
export async function errorOf(
  response: APIResponse,
): Promise<z.output<typeof errorBodySchema>["error"]> {
  return errorBodySchema.parse(await response.json()).error;
}

/** Removes method types from the payment's E1, as a merchant disabling them while a session is open; the next refresh sees it. */
export async function unlistMockMethods(
  request: APIRequestContext,
  paymentId: string,
  types: readonly string[],
): Promise<void> {
  const response = await request.post(`${BACKEND}/payments/${paymentId}/mock/unlist`, {
    headers: { "api-key": MOCK_SECRET_KEY },
    data: { types },
  });
  if (!response.ok()) throw new Error(`unlist failed: ${response.status()}`);
}

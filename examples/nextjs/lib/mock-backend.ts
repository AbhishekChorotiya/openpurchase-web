// Server-only merchant backend for the mock API: the secret key never reaches the browser bundle.
import "server-only";

import { APP_ORIGIN, LOCAL_MOCK_API, MOCK_PUBLISHABLE_KEY } from "../dev-config";

// Public test value, same as apps/playground/server/playground-constants.ts.
const MOCK_SECRET_KEY = "snd_mockPlaygroundSecretKey0001"; // gitleaks:allow
const MOCK_PROFILE_ID = "pro_mockPlayground0001";

const AMOUNT = 6540;
const CURRENCY = "USD";
const CUSTOMER_ID = "playground_customer";

/** Mock scenarios the example lets the URL pick (`/?scenario=three-ds`); anything else falls back to `cards`. */
const SCENARIOS = new Set(["cards", "three-ds", "succeeded", "customer", "eur", "expired"]);

interface MockPayment {
  readonly payment_id?: unknown;
  readonly client_secret?: unknown;
  readonly status?: unknown;
  readonly amount?: unknown;
  readonly currency?: unknown;
}

/** Creates a payment with the secret key and returns only what the browser needs. */
export async function createPayment(scenario: string | undefined): Promise<string> {
  const response = await fetch(`${LOCAL_MOCK_API}/payments`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "api-key": MOCK_SECRET_KEY },
    // No billing or shipping address: the SDK collects them as required fields (M2 form builder).
    body: JSON.stringify({
      amount: AMOUNT,
      currency: CURRENCY,
      confirm: false,
      profile_id: MOCK_PROFILE_ID,
      customer_id: CUSTOMER_ID,
      metadata: {
        mock_scenario: scenario !== undefined && SCENARIOS.has(scenario) ? scenario : "cards",
      },
      return_url: `${APP_ORIGIN}/return`,
    }),
  });
  const payment = (await response.json()) as MockPayment;
  if (!response.ok || typeof payment.client_secret !== "string") {
    throw new Error(`The mock backend refused to create a payment (HTTP ${response.status}).`);
  }
  return payment.client_secret;
}

export interface PaymentStatus {
  readonly status: string;
  readonly amount: number | undefined;
  readonly currency: string | undefined;
}

const PAYMENT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Reads a payment's status on the server for the return page.
 * The mock answers this route only for the publishable key plus the payment's client secret (the real
 * backend also accepts the secret key); the client secret comes from the return URL and is never rendered.
 */
export async function retrievePayment(
  paymentId: string,
  clientSecret: string,
): Promise<PaymentStatus | undefined> {
  if (!PAYMENT_ID.test(paymentId)) return undefined;
  const url = new URL(`/payments/${paymentId}`, LOCAL_MOCK_API);
  url.searchParams.set("client_secret", clientSecret);
  const response = await fetch(url, {
    cache: "no-store",
    headers: { "api-key": MOCK_PUBLISHABLE_KEY },
  });
  if (!response.ok) return undefined;
  const payment = (await response.json()) as MockPayment;
  return {
    status: typeof payment.status === "string" ? payment.status : "unknown",
    amount: typeof payment.amount === "number" ? payment.amount : undefined,
    currency: typeof payment.currency === "string" ? payment.currency : undefined,
  };
}

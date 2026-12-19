// The mock's wallet side: what a Google Pay, Apple Pay or PayPal confirm must look like (doc 10 §4) and how a wallet scenario shapes E3.
// SECURITY: messages name keys and paths, never the values a customer's wallet sent.
import type { Response } from "express";

import { fail, missingParam } from "./mock-responses.ts";
import { fixtureOfScenario, scenarioOf } from "./mock-store.ts";
import type { Body, Payment } from "./mock-store.ts";
import { walletScenarios } from "./wallet-scenarios.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const GOOGLE_KEYS = ["type", "description", "info", "tokenization_data"];
const APPLE_KEYS = ["payment_data", "payment_method", "transaction_identifier"];
// The SDK sends only these; the rest of the backend's `ApplepayPaymentMethod` is filled by the backend.
const APPLE_METHOD_KEYS = ["display_name", "network", "type"];

interface SheetWallet {
  // The key under `payment_method_data.wallet` that holds the wallet's token.
  readonly variant: string;
  readonly check: (
    res: Response,
    wallet: Record<string, unknown>,
    body: Record<string, unknown>,
  ) => boolean;
}

// Each wallet whose confirm carries a token: PayPal's variant is the backend's `paypal_sdk` (its order id), not its type, so
// it never collides with the payment element's `paypal_redirect`.
const SHEET_WALLETS: Readonly<Record<string, SheetWallet>> = {
  google_pay: { variant: "google_pay", check: checkGooglePay },
  apple_pay: { variant: "apple_pay", check: checkApplePay },
  paypal: { variant: "paypal_sdk", check: checkPaypalSdk },
};

/** The order id E9 returns for PayPal; the mock never talks to PayPal. A PayPal confirm must carry exactly this one. */
export const MOCK_PAYPAL_ORDER_ID = "MOCKPAYPALORDER0001";

/** Whether this confirm body is a wallet sheet's payment (and not a redirect method of the payment element). */
export function isSheetWalletConfirm(body: Record<string, unknown>): boolean {
  const type = body["payment_method_type"];
  if (body["payment_method"] !== "wallet" || typeof type !== "string") return false;
  const variant = SHEET_WALLETS[type]?.variant;
  if (variant === undefined) return false;
  const data = body["payment_method_data"];
  const wallet = isRecord(data) ? data["wallet"] : undefined;
  // A body that holds another variant (a redirect method) is not this wallet's sheet.
  const keys = isRecord(wallet) ? Object.keys(wallet) : [];
  return keys.length === 0 || keys.includes(variant);
}

const unprocessable = (res: Response, problem: string): false => {
  fail(res, 422, "IR_06", `Json deserialize error: ${problem}`);
  return false;
};

// The connector name of the payment's entry of this wallet in E3: the one the SDK must name.
function walletConnector(payment: Payment, wallet: string): unknown {
  const recorded = scenarioOf(fixtureOfScenario(payment.scenario)).sessionTokens.body;
  const listed: unknown = recorded["session_token"];
  const entries: readonly unknown[] = Array.isArray(listed) ? listed : [];
  const entry = entries.find((one) => isRecord(one) && one["wallet_name"] === wallet);
  return isRecord(entry) ? entry["connector"] : undefined;
}

// What the backend does with `payment_data`: base64 of the token's JSON text. Checked without keeping or showing the value.
function isEncodedJson(value: unknown): boolean {
  if (typeof value !== "string" || value === "") return false;
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) return false;
  try {
    return isRecord(JSON.parse(bytes.toString("utf8")));
  } catch {
    return false;
  }
}

const hasStrings = (value: unknown, keys: readonly string[]): boolean =>
  isRecord(value) && keys.every((key) => typeof value[key] === "string");

function checkGooglePay(res: Response, wallet: Record<string, unknown>): boolean {
  const google = wallet["google_pay"];
  if (!isRecord(google)) return false;
  const unknownKey = Object.keys(google).find((key) => !GOOGLE_KEYS.includes(key));
  if (unknownKey !== undefined) return unprocessable(res, `unknown field \`${unknownKey}\``);
  if (!hasStrings(google, ["type", "description"])) {
    missingParam(res, "payment_method_data.wallet.google_pay.description");
    return false;
  }
  if (!hasStrings(google["info"], ["card_network", "card_details"])) {
    missingParam(res, "payment_method_data.wallet.google_pay.info");
    return false;
  }
  if (!hasStrings(google["tokenization_data"], ["type", "token"])) {
    missingParam(res, "payment_method_data.wallet.google_pay.tokenization_data");
    return false;
  }
  return true;
}

function checkApplePay(res: Response, wallet: Record<string, unknown>): boolean {
  const apple = wallet["apple_pay"];
  if (!isRecord(apple)) return false;
  const unknownKey = Object.keys(apple).find((key) => !APPLE_KEYS.includes(key));
  if (unknownKey !== undefined) return unprocessable(res, `unknown field \`${unknownKey}\``);
  if (!hasStrings(apple, ["transaction_identifier"])) {
    missingParam(res, "payment_method_data.wallet.apple_pay.transaction_identifier");
    return false;
  }
  if (!isEncodedJson(apple["payment_data"])) {
    return unprocessable(res, "`payment_data` is not the base64 of a JSON object");
  }
  const method = apple["payment_method"];
  if (!hasStrings(method, APPLE_METHOD_KEYS)) {
    missingParam(res, "payment_method_data.wallet.apple_pay.payment_method");
    return false;
  }
  const extra = isRecord(method)
    ? Object.keys(method).find((key) => !APPLE_METHOD_KEYS.includes(key))
    : undefined;
  if (extra !== undefined) return unprocessable(res, `the SDK never sends \`${extra}\``);
  return true;
}

// The backend's `PayPalWalletData`: the order id E9 made. The SDK also sends the experience, as the old SDK did.
function checkPaypalSdk(
  res: Response,
  wallet: Record<string, unknown>,
  body: Record<string, unknown>,
): boolean {
  const paypal = wallet["paypal_sdk"];
  if (!isRecord(paypal)) return false;
  const unknownKey = Object.keys(paypal).find((key) => key !== "token");
  if (unknownKey !== undefined) return unprocessable(res, `unknown field \`${unknownKey}\``);
  if (typeof paypal["token"] !== "string") {
    missingParam(res, "payment_method_data.wallet.paypal_sdk.token");
    return false;
  }
  if (body["payment_experience"] !== "invoke_sdk_client") {
    missingParam(res, "payment_experience");
    return false;
  }
  // The only order this mock made: a token that is not it was invented by the page or the SDK.
  if (paypal["token"] !== MOCK_PAYPAL_ORDER_ID) {
    fail(res, 400, "IR_07", "The order was not created for this payment");
    return false;
  }
  return true;
}

/**
 * Checks the confirm body of a wallet sheet's payment: the wire shape of the backend's `GooglePayWalletData`,
 * `ApplePayWalletData` or `PayPalWalletData`, and that `connector` names the connector E3 offered. Returns false after
 * answering with the error. It checks shape only; the mock cannot tell a real token from a made-up one (PayPal's order id is
 * the one exception: the mock made it).
 */
export function checkWalletConfirm(
  res: Response,
  payment: Payment,
  body: Record<string, unknown>,
): boolean {
  const type = body["payment_method_type"];
  const sheet = typeof type === "string" ? SHEET_WALLETS[type] : undefined;
  if (typeof type !== "string" || sheet === undefined) {
    fail(res, 400, "IR_07", "The payment method type is not enabled for this payment");
    return false;
  }
  const data = body["payment_method_data"];
  const wallet = isRecord(data) ? data["wallet"] : undefined;
  if (!isRecord(wallet) || !isRecord(wallet[sheet.variant])) {
    missingParam(res, `payment_method_data.wallet.${sheet.variant}`);
    return false;
  }
  if (Object.keys(wallet).length !== 1) return unprocessable(res, "wallet holds one variant");
  if (!sheet.check(res, wallet, body)) return false;
  const connector = body["connector"];
  if (!Array.isArray(connector) || connector.length === 0) {
    missingParam(res, "connector");
    return false;
  }
  if (connector[0] !== walletConnector(payment, type)) {
    fail(res, 400, "IR_07", "The connector is not the one the session token named");
    return false;
  }
  return true;
}

/** E3 of a wallet scenario: the Google Pay entry asks the sheet for a shipping address when the scenario says so. */
export function withWalletFlags(body: Body, payment: Payment): Body {
  const scenario = walletScenarios.get(payment.scenario);
  const entries = body["session_token"];
  if (scenario === undefined || !Array.isArray(entries)) return body;
  return {
    ...body,
    session_token: entries.map((entry: { wallet_name?: string }) =>
      entry.wallet_name === "google_pay"
        ? { ...entry, shipping_address_required: scenario.isShippingRequired }
        : entry,
    ),
  };
}

const isApple = (entry: unknown): boolean =>
  isRecord(entry) && entry["wallet_name"] === "apple_pay";

/**
 * E3 answers that carry the Apple Pay entry: the first (the mount's) is as recorded; every later one is a click's merchant
 * validation, with a fresh session. A scenario can make that call fail the way the backend's own Apple call does, with the
 * `no_session_token_received` entry. The count is kept in the payment, never in the answer.
 */
export function withAppleSession(body: Body, payment: Payment): Body {
  const entries = body["session_token"];
  if (!Array.isArray(entries) || !entries.some(isApple)) return body;
  payment.appleSessionCalls += 1;
  const call = payment.appleSessionCalls;
  const isRefetch = call > 1;
  const isFailing =
    isRefetch && walletScenarios.get(payment.scenario)?.isAppleRefetchFailing === true;
  return {
    ...body,
    session_token: entries.map((entry: unknown) => {
      if (!isApple(entry) || !isRecord(entry)) return entry;
      if (isFailing) return { wallet_name: "no_session_token_received" };
      const session = entry["session_token_data"];
      return isRefetch && isRecord(session)
        ? { ...entry, session_token_data: { ...session, nonce: `mock_nonce_${call}` } }
        : entry;
    }),
  };
}

// The mock's wallet side: what a Google Pay confirm must look like (doc 10 §4) and how a wallet scenario shapes E3.
// SECURITY: messages name keys and paths, never the values a customer's wallet sent.
import type { Response } from "express";

import { fail, missingParam } from "./mock-responses.ts";
import { fixtureOfScenario, scenarioOf } from "./mock-store.ts";
import type { Body, Payment } from "./mock-store.ts";
import { walletScenarios } from "./wallet-scenarios.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const GOOGLE_KEYS = ["type", "description", "info", "tokenization_data"];

const unprocessable = (res: Response, problem: string): false => {
  fail(res, 422, "IR_06", `Json deserialize error: ${problem}`);
  return false;
};

// The connector name of the payment's Google Pay entry in E3: the one the SDK must name.
function googlePayConnector(payment: Payment): unknown {
  const recorded = scenarioOf(fixtureOfScenario(payment.scenario)).sessionTokens.body;
  const listed: unknown = recorded["session_token"];
  const entries: readonly unknown[] = Array.isArray(listed) ? listed : [];
  const google = entries.find((entry) => isRecord(entry) && entry["wallet_name"] === "google_pay");
  return isRecord(google) ? google["connector"] : undefined;
}

const hasStrings = (value: unknown, keys: readonly string[]): boolean =>
  isRecord(value) && keys.every((key) => typeof value[key] === "string");

/**
 * Checks the confirm body of a Google Pay payment: the wire shape of the backend's `GooglePayWalletData`, and that
 * `connector` names the connector E3 offered. Returns false after answering with the error. It checks shape only; the
 * mock cannot tell a real token from a made-up one.
 */
export function checkWalletConfirm(
  res: Response,
  payment: Payment,
  body: Record<string, unknown>,
): boolean {
  if (body["payment_method_type"] !== "google_pay") {
    fail(res, 400, "IR_07", "The payment method type is not enabled for this payment");
    return false;
  }
  const data = body["payment_method_data"];
  const wallet = isRecord(data) ? data["wallet"] : undefined;
  if (!isRecord(wallet) || !isRecord(wallet["google_pay"])) {
    missingParam(res, "payment_method_data.wallet.google_pay");
    return false;
  }
  if (Object.keys(wallet).length !== 1) return unprocessable(res, "wallet holds one variant");
  const google = wallet["google_pay"];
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
  const connector = body["connector"];
  if (!Array.isArray(connector) || connector.length === 0) {
    missingParam(res, "connector");
    return false;
  }
  if (connector[0] !== googlePayConnector(payment)) {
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

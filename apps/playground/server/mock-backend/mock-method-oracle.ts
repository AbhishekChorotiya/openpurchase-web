// The mock confirm oracle for a non-card method of a payment element scenario (doc 10 §4, doc 24 §10). It states what
// the SDK's body must satisfy and reads the payment's own E1 listing, so a method is accepted only when the list the
// SDK showed offers it: `payment_method` and `payment_method_type` must name a listed row, `payment_method_data` holds
// that family key (and `billing`) and nothing else, the family key holds exactly one variant object, `bank_name` is one
// of the row's `bank_names` and `payment_experience` one of its experiences. Unknown keys are a 422 like the backend's
// `deny_unknown_fields`. Address shapes and the country enum are checked by mock-billing.ts for every confirm.
// SECURITY: messages name keys and paths, never the values a customer typed.
import type { Response } from "express";

import { fail, missingParam } from "./mock-responses.ts";
import { paymentElementListing } from "./mock-payment-element.ts";
import type { Payment } from "./mock-store.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listedRow = (
  payment: Payment,
  method: unknown,
  type: unknown,
): Record<string, unknown> | undefined => {
  const rows = paymentElementListing(payment)?.body["payment_methods_enabled"];
  if (!Array.isArray(rows)) return undefined;
  return rows.find(
    (row): row is Record<string, unknown> =>
      isRecord(row) && row["payment_method"] === method && row["payment_method_type"] === type,
  );
};

const unprocessable = (res: Response, problem: string): false => {
  fail(res, 422, "IR_06", `Json deserialize error: ${problem}`);
  return false;
};

/**
 * Checks the confirm body of a non-card method; returns the method type after the checks pass, or undefined after
 * answering with the error.
 */
export function checkMethodConfirm(
  res: Response,
  payment: Payment,
  body: Record<string, unknown>,
): string | undefined {
  const method = body["payment_method"];
  const type = body["payment_method_type"];
  if (typeof type !== "string") {
    missingParam(res, "payment_method_type");
    return undefined;
  }
  const row = listedRow(payment, method, type);
  if (row === undefined) {
    fail(res, 400, "IR_07", "The payment method type is not enabled for this payment");
    return undefined;
  }
  const data = body["payment_method_data"];
  const family = isRecord(data) && typeof method === "string" ? data[method] : undefined;
  if (!isRecord(family)) {
    missingParam(res, `payment_method_data.${String(method)}`);
    return undefined;
  }
  const extra = isRecord(data)
    ? Object.keys(data).find((key) => key !== method && key !== "billing")
    : undefined;
  if (extra !== undefined) {
    unprocessable(res, `unknown field \`${extra}\` in payment_method_data`);
    return undefined;
  }
  const variants = Object.values(family);
  if (variants.length !== 1 || !isRecord(variants[0])) {
    unprocessable(res, `expected one variant object in payment_method_data.${String(method)}`);
    return undefined;
  }
  const bankName = variants[0]["bank_name"];
  const bankNames = row["bank_names"];
  if (bankName !== undefined && Array.isArray(bankNames) && !bankNames.includes(bankName)) {
    unprocessable(res, "unknown variant for `bank_name`");
    return undefined;
  }
  const experience = body["payment_experience"];
  const experiences = row["payment_experience"];
  if (
    experience !== undefined &&
    !(Array.isArray(experiences) && experiences.includes(experience))
  ) {
    unprocessable(res, "unknown variant for `payment_experience`");
    return undefined;
  }
  return type;
}

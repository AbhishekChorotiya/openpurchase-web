// Serve-time derivation of the payment element scenarios' E1 and E2 (doc 24 §10): the recorded `eur` pair with the one
// method it lacks, afterpay_clearpay, added by cloning the recorded klarna entry (same experience, same connector).
// `raw_configs` stays as recorded: its contexts already cover AfterpayClearpay for stripe, so no context is invented.
import type { Recorded } from "./mock-store.ts";

const AFTERPAY = "afterpay_clearpay";
const KLARNA = "klarna";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function withAfterpay(entries: readonly unknown[], typeOf: (entry: unknown) => unknown): unknown[] {
  if (entries.some((entry) => typeOf(entry) === AFTERPAY)) return [...entries];
  const klarna = entries.find((entry) => typeOf(entry) === KLARNA);
  if (!isRecord(klarna)) return [...entries];
  return [...entries, { ...klarna, payment_method_type: AFTERPAY }];
}

/**
 * E1 for a payment element scenario: `own` (the payment fixture's list: intent, saved cards) with the enabled methods of
 * `base` (the `eur` list) plus afterpay_clearpay, minus the types an admin call unlisted.
 */
export function deriveListing(
  base: Recorded,
  own: Recorded,
  unlisted: ReadonlySet<string>,
): Recorded {
  const rows = base.body["payment_methods_enabled"];
  if (own.status !== 200 || !Array.isArray(rows)) return own;
  const typeOf = (row: unknown): unknown =>
    isRecord(row) ? row["payment_method_type"] : undefined;
  const enabled = withAfterpay(rows, typeOf).filter((row) => !unlisted.has(String(typeOf(row))));
  return { status: own.status, body: { ...own.body, payment_methods_enabled: enabled } };
}

/** E2 for a payment element scenario: `recorded` with afterpay_clearpay eligible where klarna is, when `isEligible`. */
export function deriveEligibility(recorded: Recorded, isEligible: boolean): Recorded {
  const methods = recorded.body["payment_methods"];
  if (!isEligible || recorded.status !== 200 || !Array.isArray(methods)) return recorded;
  const derived = methods.map((method: unknown) => {
    if (!isRecord(method) || method["payment_method"] !== "pay_later") return method;
    const types = method["payment_method_types"];
    if (!Array.isArray(types)) return method;
    const typeOf = (entry: unknown): unknown =>
      isRecord(entry) ? entry["payment_method_type"] : undefined;
    return { ...method, payment_method_types: withAfterpay(types, typeOf) };
  });
  return { status: recorded.status, body: { ...recorded.body, payment_methods: derived } };
}

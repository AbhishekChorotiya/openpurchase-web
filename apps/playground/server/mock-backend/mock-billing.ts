// The mock confirm oracle for collected billing details (doc 24 §10, doc 10 §4); its required lists are in
// billing-scenarios.ts, written by hand from the evaluation of the recorded config, independent of the SDK's engine.
// Collected values go where the config's `_confirm_request_write_path` says: `payment_method_data.billing.*` for
// billing, and the root `email` for connectors whose rule asks for it. A top-level `billing` is never expected.
import type { Response } from "express";

import { fail, missingParam } from "./mock-responses.ts";
import { COUNTRY_ALPHA2, STATE_REQUIRED_COUNTRIES } from "./mock-lists.generated.ts";
import { billingScenarios } from "./billing-scenarios.ts";
import type { Payment } from "./mock-store.ts";

const BILLING = "payment_method_data.billing";
const ADDRESS = `${BILLING}.address`;
// What the backend deserializes (api_models Address and PhoneDetails); any other key is a 422 IR_06.
const addressKeys = new Set([
  "city",
  "country",
  "line1",
  "line2",
  "line3",
  "zip",
  "state",
  "first_name",
  "last_name",
  "origin_zip",
]);
const phoneKeys = new Set(["country_code", "number"]);
const billingKeys = new Set(["address", "phone", "email"]);
const countries: ReadonlySet<string> = new Set(COUNTRY_ALPHA2);
const stateCountries: ReadonlySet<string> = new Set(STATE_REQUIRED_COUNTRIES);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function valueAt(body: Record<string, unknown>, path: string): unknown {
  let current: unknown = body;
  for (const segment of path.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

const isFilled = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

// SECURITY: messages name keys and paths, never the values a customer typed.
function unknownKey(
  container: unknown,
  allowed: ReadonlySet<string>,
  where: string,
): string | undefined {
  if (!isRecord(container)) return undefined;
  const key = Object.keys(container).find((name) => !allowed.has(name));
  return key === undefined ? undefined : `unknown field \`${key}\` in ${where}`;
}

// The first shape problem of one Address-like object, or undefined.
function addressProblem(holder: unknown, where: string): string | undefined {
  if (!isRecord(holder)) return undefined;
  const found =
    unknownKey(holder, billingKeys, where) ??
    unknownKey(holder["address"], addressKeys, `${where}.address`) ??
    unknownKey(holder["phone"], phoneKeys, `${where}.phone`);
  if (found !== undefined) return found;
  const country = isRecord(holder["address"]) ? holder["address"]["country"] : undefined;
  if (country !== undefined && (typeof country !== "string" || !countries.has(country))) {
    return `unknown variant for \`country\` in ${where}.address`;
  }
  return undefined;
}

/** Shape checks for every confirm: unknown keys under billing and shipping, and the country enum. Returns false after answering. */
export function checkAddressShapes(res: Response, body: Record<string, unknown>): boolean {
  const paymentMethodData = body["payment_method_data"];
  const billing = isRecord(paymentMethodData) ? paymentMethodData["billing"] : undefined;
  const problem = addressProblem(billing, BILLING) ?? addressProblem(body["shipping"], "shipping");
  if (problem === undefined) return true;
  fail(res, 422, "IR_06", `Json deserialize error: ${problem}`);
  return false;
}

/**
 * Required billing for the billing-required* scenarios: the first missing write path is a 400 IR_04 naming it, and the
 * payment stays as it was (unverified against the real backend, where connectors reject after routing instead).
 * Returns false after answering.
 */
export function checkRequiredBilling(
  res: Response,
  payment: Payment,
  body: Record<string, unknown>,
): boolean {
  const scenario = billingScenarios.get(payment.scenario);
  if (scenario === undefined) return true;
  const country = valueAt(body, `${ADDRESS}.country`);
  // A state is required in the listed countries, and when the country is not known yet (it is required itself).
  const isStateRequired =
    scenario.isStateCountryDependent &&
    (typeof country !== "string" || stateCountries.has(country));
  const paths = isStateRequired
    ? scenario.required.flatMap((path) =>
        path === `${ADDRESS}.country` ? [path, `${ADDRESS}.state`] : [path],
      )
    : scenario.required;
  const missing = paths.find(
    (path) => !scenario.intentProvides.includes(path) && !isFilled(valueAt(body, path)),
  );
  if (missing === undefined) return true;
  missingParam(res, missing);
  return false;
}

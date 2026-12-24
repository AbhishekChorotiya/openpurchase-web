// The schema-driven form calls of a payment session, and the checks on what the merchant passes to them and to `confirm()`.
import {
  type FetchFormSchemaOptions,
  type FormSchema,
  type FormValues,
  IntegrationError,
  type PaymentSession,
} from "@openpurchase/core/public";

import { isOneOf } from "@openpurchase/core/lib";
import { toCallError } from "./controller-errors.js";
import type { ControllerLink } from "./controller-link.js";

// SECURITY: the same caps as the controller's schema; a bigger `fields` is refused here, before it is sent.
const MAX_FIELD_ENTRIES = 32;
const MAX_FIELD_KEY_LENGTH = 64;
const MAX_FIELD_VALUE_LENGTH = 512;
const MAX_FIELDS_BYTES = 24 * 1024;
// Must stay longer than the engine's SCHEMA_WAIT_MS (11 s, the E2 request timeout plus a margin) plus one hop.
const FORM_TIMEOUT_MS = 15_000;
// Dev only: ids that are safe to print; anything else is only counted.
const PLAIN_FIELD_ID = /^[a-z_.]{1,64}$/;

/** `fetchFormSchema` and `validateForm` of a session. `knownFieldIds` collects, in development builds, the ids it was asked for. */
export function createFormCalls(
  link: ControllerLink,
  assertLive: (name: string) => void,
  knownFieldIds: Set<string>,
): Pick<PaymentSession, "fetchFormSchema" | "validateForm"> {
  const formCall = async <T extends "form.schema" | "form.validate">(
    name: string,
    type: T,
    payload: Parameters<typeof link.request<T>>[1],
  ) => {
    try {
      assertLive(name);
      return await link.request(type, payload, { timeoutMs: FORM_TIMEOUT_MS });
    } catch (error) {
      // destroy() closes the link, which rejects a pending request; that is not a retryable failure.
      assertLive(name);
      throw toCallError(name, error);
    }
  };
  return {
    fetchFormSchema: async (paymentMethodType, options) => {
      const schema: FormSchema = await formCall("fetchFormSchema", "form.schema", {
        paymentMethodType,
        ...pickOptions("fetchFormSchema", options, ["billingCountry", "savedPaymentMethodId"]),
      });
      if (__OP_ALLOW_LOCAL_API__) for (const { id } of schema.fields) knownFieldIds.add(id);
      return schema;
    },
    validateForm: async (paymentMethodType, values, options) =>
      formCall("validateForm", "form.validate", {
        paymentMethodType,
        ...pickOptions("validateForm", options, ["savedPaymentMethodId"]),
        values: pickFields("validateForm", values),
      }),
  };
}

/** Dev only: warns about `fields` ids that no rendered schema has. */
export function warnIgnoredFields(knownFieldIds: ReadonlySet<string>, fields: FormValues): void {
  if (knownFieldIds.size === 0) return;
  const ignored = Object.keys(fields).filter((id) => !knownFieldIds.has(id));
  if (ignored.length === 0) return;
  const shown = ignored.every((id) => PLAIN_FIELD_ID.test(id))
    ? ignored.join(", ")
    : `${String(ignored.length)} ids`;
  console.warn(
    `OpenPurchase: confirm() ignores fields that are not in fetchFormSchema(): ${shown}.`,
  );
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// Explicit key picking: an unknown key or an empty or non-string value is refused, naming the option, never its value.
function pickOptions(
  name: string,
  options: FetchFormSchemaOptions | undefined,
  allowed: readonly (keyof FetchFormSchemaOptions)[],
): FetchFormSchemaOptions {
  if (options === undefined) return {};
  if (!isPlainObject(options)) {
    throw new IntegrationError("invalid_option", `${name}(): options must be an object.`);
  }
  const picked: Record<string, string> = {};
  for (const key of Object.keys(options)) {
    if (!isOneOf(allowed, key)) {
      throw new IntegrationError("invalid_option", `${name}(): unknown option.`);
    }
    const value: unknown = options[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") {
      throw new IntegrationError("invalid_option", `${name}(): ${key} must be a non-empty string.`);
    }
    picked[key] = value;
  }
  return picked;
}

/** A copy of `fields` within the caps. SECURITY: values are customer entries; the errors name the option, never a key or a value. */
export function pickFields(name: string, values: FormValues): FormValues {
  const bad = (reason: string) => new IntegrationError("invalid_option", `${name}(): ${reason}`);
  if (!isPlainObject(values)) throw bad("fields must be a plain object of strings.");
  const entries = Object.entries(values);
  if (entries.length > MAX_FIELD_ENTRIES) throw bad("fields has too many entries.");
  for (const [key, value] of entries) {
    if (typeof value !== "string") throw bad("every field value must be a string.");
    if (key === "" || key.length > MAX_FIELD_KEY_LENGTH || value.length > MAX_FIELD_VALUE_LENGTH) {
      throw bad("a field id or value is too long.");
    }
  }
  // A copy: `fromEntries` keeps an own `__proto__` key as data, and later changes by the caller do not reach the send.
  const copy = Object.fromEntries(entries);
  if (JSON.stringify(copy).length > MAX_FIELDS_BYTES) throw bad("fields is too large.");
  return copy;
}

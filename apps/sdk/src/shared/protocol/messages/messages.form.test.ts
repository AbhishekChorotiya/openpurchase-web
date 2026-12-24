// Tests for the form frame's message schemas: strict shapes, caps, the Sensitive brand and the address options.
import { markSensitive, type NoSensitive } from "@openpurchase/core/lib";
import type { FormValues } from "@openpurchase/core/public";
import { describe, expect, it } from "vitest";

import { bootOptionsSchema } from "../boot-params.js";
import { serializedLength } from "../message-size.js";
import { addressOptionsSchema } from "./host/address-options.js";
import { controllerToForm, formToController } from "./sibling/controller-form.js";
import { FORM_REQUEST_MAX_BYTES } from "./field-values.js";
import { FORM_SCHEMA_MAX_BYTES } from "./form-field.js";
import { elementTypeSchema } from "./field-types.js";
import { formToHost, hostToForm } from "./host/host-form.js";

const project = formToController.requests["form.project"];
const collect = controllerToForm.requests["form.collect"];
const showErrors = controllerToForm.requests["form.errors"];
const addressChanged = formToHost.events["address.changed"];
const options = hostToForm.events["element.options"];

const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;
const entries = (count: number, value = "v") =>
  Object.fromEntries([...Array(count).keys()].map((i) => [`k${i}`, value]));

const field = (id: string, kind: string, count = 0) => ({
  id,
  kind,
  required: true,
  label: "Label",
  options: [...Array(count).keys()].map((i) => ({
    value: `V${i}`,
    label: `Option number ${i} with a long display name`,
  })),
  rules: [{ rule: "required" }],
});
const schema = (fields: readonly object[]) => ({
  version: 1,
  paymentMethodType: "card",
  requiresCardFields: true,
  complete: true,
  fields,
});
const reply = (fields: readonly object[], extra: object = {}) => ({
  schema: schema(fields),
  defaults: {},
  messages: { field_required: "Required.", field_invalid: "Invalid." },
  ...extra,
});

describe("form.project", () => {
  it("takes the billing mode, an optional country and a locale tag, and nothing else", () => {
    expect(ok(project.request, { mode: "billing", locale: "en" })).toBe(true);
    expect(ok(project.request, { mode: "billing", country: "DE", locale: "ar-EG" })).toBe(true);
    expect(ok(project.request, { mode: "shipping", locale: "en" })).toBe(false);
    expect(ok(project.request, { mode: "billing" })).toBe(false);
    expect(ok(project.request, { mode: "billing", locale: "EN" })).toBe(false);
    expect(ok(project.request, { mode: "billing", country: "D".repeat(17), locale: "en" })).toBe(
      false,
    );
    expect(ok(project.request, { mode: "billing", locale: "en", extra: 1 })).toBe(false);
  });

  it("accepts a reply with layout, defaults, country and messages", () => {
    const withLayout = { ...field("a", "text"), layout: { row: "r1", weight: 2 } };
    expect(ok(project.response, reply([withLayout], { defaults: { a: "x" }, country: "DE" }))).toBe(
      true,
    );
  });

  it("rejects a bad layout, an extra top-level key and a missing message", () => {
    const withLayout = (layout: object) => reply([{ ...field("a", "text"), layout }]);
    expect(ok(project.response, withLayout({ row: "r", weight: 5 }))).toBe(false);
    expect(ok(project.response, withLayout({ row: "r", weight: 0 }))).toBe(false);
    expect(ok(project.response, withLayout({ row: "r".repeat(65), weight: 1 }))).toBe(false);
    expect(ok(project.response, withLayout({ row: "r", weight: 1, extra: 1 }))).toBe(false);
    expect(ok(project.response, reply([], { extra: 1 }))).toBe(false);
    expect(ok(project.response, { ...reply([]), messages: { field_required: "x" } })).toBe(false);
  });

  it("caps fields at 64, options at 400 per field and 1024 in total", () => {
    const fields = (count: number) => [...Array(count).keys()].map((i) => field(`f${i}`, "text"));
    expect(ok(project.response, reply(fields(64)))).toBe(true);
    expect(ok(project.response, reply(fields(65)))).toBe(false);
    expect(ok(project.response, reply([field("a", "select", 400)]))).toBe(true);
    expect(ok(project.response, reply([field("a", "select", 401)]))).toBe(false);
    const three = [field("a", "select", 400), field("b", "select", 400), field("c", "select", 224)];
    expect(ok(project.response, reply(three))).toBe(true);
    expect(ok(project.response, reply([...three, field("d", "select", 1)]))).toBe(false);
  });

  it("accepts the worst real case: 252 countries, 260 phone codes and 64 states, under the byte cap", () => {
    const worst = reply([
      field("billing.address.country", "country", 252),
      field("billing.phone.country_code", "phone_country_code", 260),
      field("billing.address.state", "state", 64),
    ]);
    expect(ok(project.response, worst)).toBe(true);
    expect(serializedLength(worst)).toBeLessThan(FORM_SCHEMA_MAX_BYTES);
  });

  it("caps defaults at 32 entries, 64-character keys and 512-character values", () => {
    const withDefaults = (defaults: object) => reply([], { defaults });
    expect(ok(project.response, withDefaults(entries(32)))).toBe(true);
    expect(ok(project.response, withDefaults(entries(33)))).toBe(false);
    expect(ok(project.response, withDefaults({ ["k".repeat(65)]: "v" }))).toBe(false);
    expect(ok(project.response, withDefaults({ k: "v".repeat(513) }))).toBe(false);
  });
});

describe("form.collect", () => {
  it("takes a flow id of at most 64 characters", () => {
    expect(ok(collect.request, { flowId: "flow_1", validate: false })).toBe(true);
    expect(ok(collect.request, { flowId: "f".repeat(65), validate: true })).toBe(false);
    expect(ok(collect.request, {})).toBe(false);
    expect(ok(collect.request, { flowId: "f" })).toBe(false);
    expect(ok(collect.request, { flowId: "f", validate: "yes" })).toBe(false);
    expect(ok(collect.request, { flowId: "f", validate: true, extra: 1 })).toBe(false);
  });

  it("answers with values, with errors or with not ready, never two of them", () => {
    expect(ok(collect.response, { values: entries(32, "v".repeat(512)), edited: [] })).toBe(true);
    expect(ok(collect.response, { values: entries(33), edited: [] })).toBe(false);
    expect(ok(collect.response, { values: entries(1), edited: ["a"] })).toBe(true);
    expect(ok(collect.response, { values: entries(1), edited: Array(65).fill("a") })).toBe(false);
    expect(ok(collect.response, { values: entries(1) })).toBe(false);
    expect(ok(collect.response, { notReady: true })).toBe(true);
    expect(ok(collect.response, { notReady: false })).toBe(false);
    expect(ok(collect.response, { notReady: true, values: {}, edited: [] })).toBe(false);
    expect(ok(collect.response, { errors: [{ field: "a", code: "field_required" }] })).toBe(true);
    expect(
      ok(collect.response, { errors: [{ field: "a", code: "field_invalid", rule: "regex" }] }),
    ).toBe(true);
    expect(ok(collect.response, { values: {}, edited: [], errors: [] })).toBe(false);
    expect(ok(collect.response, {})).toBe(false);
  });

  it("allows only ids and codes in an error, and at most 64 of them", () => {
    const error = { field: "a", code: "field_required" };
    expect(ok(collect.response, { errors: [{ ...error, value: "x" }] })).toBe(false);
    expect(ok(collect.response, { errors: [{ ...error, message: "x" }] })).toBe(false);
    expect(ok(collect.response, { errors: [{ ...error, code: "weird" }] })).toBe(false);
    expect(ok(collect.response, { errors: Array(64).fill(error) })).toBe(true);
    expect(ok(collect.response, { errors: Array(65).fill(error) })).toBe(false);
  });

  it("keeps the worst case under the 32 KiB message cap", () => {
    const values = Object.fromEntries(
      [...Array(32).keys()].map((i) => [
        `${"k".repeat(60)}${String(i).padStart(4, "0")}`,
        "v".repeat(512),
      ]),
    );
    const edited = Array(64).fill("k".repeat(64));
    expect(serializedLength({ values, edited })).toBeLessThan(FORM_REQUEST_MAX_BYTES);
  });
});

describe("form.errors", () => {
  const error = { field: "billing.address.line1", code: "field_required", message: "Required." };

  it("carries ids, codes and generic text, and replies with an empty object", () => {
    expect(ok(showErrors.request, { errors: [error] })).toBe(true);
    expect(ok(showErrors.request, { errors: [{ ...error, value: "x" }] })).toBe(false);
    expect(ok(showErrors.request, { errors: [{ ...error, message: "m".repeat(257) }] })).toBe(
      false,
    );
    expect(ok(showErrors.request, { errors: Array(65).fill(error) })).toBe(false);
    expect(ok(showErrors.response, {})).toBe(true);
    expect(ok(showErrors.response, { extra: 1 })).toBe(false);
  });
});

describe("events", () => {
  it("form.stale is empty and session.view carries a session id and state", () => {
    const stale = controllerToForm.events["form.stale"];
    const view = controllerToForm.events["session.view"];
    expect(ok(stale, {})).toBe(true);
    expect(ok(stale, { extra: 1 })).toBe(false);
    expect(ok(view, { sessionId: "s", state: "ready" })).toBe(true);
    expect(ok(view, { sessionId: "s", state: "weird" })).toBe(false);
  });
});

describe("address.changed", () => {
  it("carries validity, emptiness and an optional error of code, field id and message", () => {
    expect(ok(addressChanged, { complete: false, empty: true })).toBe(true);
    const error = { code: "field_invalid", field: "billing.address.zip", message: "Invalid." };
    expect(ok(addressChanged, { complete: false, empty: false, error })).toBe(true);
  });

  it("rejects a value, a brand, an unknown code and an over-long field id or message", () => {
    const base = { complete: true, empty: false };
    const error = { code: "field_required", field: "a", message: "m" };
    expect(ok(addressChanged, { ...base, value: "x" })).toBe(false);
    expect(ok(addressChanged, { ...base, brand: "visa" })).toBe(false);
    expect(ok(addressChanged, { ...base, error: { ...error, code: "card_number_invalid" } })).toBe(
      false,
    );
    expect(ok(addressChanged, { ...base, error: { ...error, field: "f".repeat(65) } })).toBe(false);
    expect(ok(addressChanged, { ...base, error: { ...error, message: "m".repeat(513) } })).toBe(
      false,
    );
    expect(ok(addressChanged, { ...base, error: { ...error, value: "x" } })).toBe(false);
  });

  it("is not a card change: the card link does not know it", () => {
    expect(Object.keys(formToHost.events)).not.toContain("element.changed");
    expect(Object.keys(formToHost.events)).not.toContain("element.advance");
  });
});

describe("element.options for the address element", () => {
  it("takes the billing mode, disabled and default values by field id", () => {
    expect(ok(options, { mode: "billing" })).toBe(true);
    expect(ok(options, { mode: "billing", disabled: true, defaultValues: { a: "x" } })).toBe(true);
    expect(ok(options, {})).toBe(false);
    expect(ok(options, { mode: "shipping" })).toBe(false);
    expect(ok(options, { mode: "billing", placeholder: "x" })).toBe(false);
  });

  it("caps default values at 32 entries, 64-character keys and 512-character values", () => {
    const withDefaults = (defaultValues: object) => ({ mode: "billing", defaultValues });
    expect(ok(options, withDefaults(entries(32)))).toBe(true);
    expect(ok(options, withDefaults(entries(33)))).toBe(false);
    expect(ok(options, withDefaults({ ["k".repeat(65)]: "v" }))).toBe(false);
    expect(ok(options, withDefaults({ k: "v".repeat(513) }))).toBe(false);
  });

  it("is the one schema for address options, and the boot schema refuses them", () => {
    expect(addressOptionsSchema).toBe(options);
    expect(ok(bootOptionsSchema, { defaultValues: { a: "x" } })).toBe(false);
    expect(ok(bootOptionsSchema, { mode: "billing" })).toBe(false);
  });

  it("shares the focus, configure, update, blur and clear events with the card element", () => {
    for (const type of [
      "element.focus",
      "element.restore_focus",
      "element.configure",
      "element.update",
      "element.blur",
      "element.clear",
    ]) {
      expect(Object.keys(hostToForm.events)).toContain(type);
    }
  });
});

describe("element types", () => {
  it("names the card types and the address element", () => {
    for (const type of [
      "card",
      "cardNumber",
      "cardExpiry",
      "cardCvc",
      "cardholderName",
      "address",
    ]) {
      expect(ok(elementTypeSchema, type)).toBe(true);
    }
    expect(ok(elementTypeSchema, "iban")).toBe(false);
  });
});

describe("sibling messages are Sensitive and host messages are not", () => {
  it("turns a values response into `never` under NoSensitive, so a host link cannot send it", () => {
    const values = markSensitive<FormValues>({ a: "x" });
    type CollectResponse = Parameters<typeof collect.response.safeParse>[0];
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<{ values: typeof values }> = { values };
    expect(rejected).toBeDefined();
    expect(ok(collect.response, { values: { a: "x" }, edited: [] } satisfies CollectResponse)).toBe(
      true,
    );
  });

  it("turns the projection's defaults and country into `never` under NoSensitive too", () => {
    const defaults = markSensitive<FormValues>({ a: "x" });
    const country = markSensitive("DE");
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejectedDefaults: NoSensitive<{ defaults: typeof defaults }> = { defaults };
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejectedCountry: NoSensitive<{ country: typeof country }> = { country };
    expect([rejectedDefaults, rejectedCountry]).toHaveLength(2);
  });
});

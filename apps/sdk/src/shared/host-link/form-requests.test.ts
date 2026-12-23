// Tests for the form messages: caps, the 252-country size bound and MessageChannel round trips over the host link.
import type { FormField, FormSchema } from "@openpurchase/core/public";
import { afterEach, describe, expect, it } from "vitest";

import { serializedLength } from "../protocol/message-size.js";
import { FORM_SCHEMA_MAX_BYTES } from "../protocol/messages/form-field.js";
import { createControllerLink, createHostLink } from "./links.js";
import { hostToController } from "./messages.js";
import { parseStringRecord } from "../matchers.fixtures.js";

const schemaRequest = hostToController.requests["form.schema"];
const validateRequest = hostToController.requests["form.validate"];
const confirmRequest = hostToController.requests["session.confirm"].request;

const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;
const entries = (count: number, key = (i: number) => `k${i}`, value = "v") =>
  Object.fromEntries([...Array(count).keys()].map((i) => [key(i), value]));

const countries = [...Array(252).keys()].map((i) => ({
  value: `${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
  label: `Country number ${i} with a long display name`,
}));

const countryField = {
  id: "billing.address.country",
  kind: "country",
  required: true,
  label: "Country",
  options: countries,
  autocomplete: "country",
  rules: [{ rule: "required" }],
  group: "address",
} as const;

const schema = (fields: FormSchema["fields"]): FormSchema => ({
  version: 1,
  paymentMethodType: "card",
  requiresCardFields: true,
  complete: true,
  fields,
});

describe("form.schema", () => {
  it("accepts a 252-country schema well under 40 KB and under the message cap", () => {
    const value = schema([countryField]);
    expect(ok(schemaRequest.response, value)).toBe(true);
    expect(serializedLength(value)).toBeLessThan(40_000);
    expect(serializedLength(value)).toBeLessThan(FORM_SCHEMA_MAX_BYTES);
  });

  it("caps options at 400 per field and 512 in total", () => {
    const field = (id: string, count: number): FormField => ({
      ...countryField,
      id,
      options: Array(count).fill(countries[0]),
    });
    expect(ok(schemaRequest.response, schema([field("a", 400)]))).toBe(true);
    expect(ok(schemaRequest.response, schema([field("a", 401)]))).toBe(false);
    expect(ok(schemaRequest.response, schema([field("a", 300), field("b", 300)]))).toBe(false);
  });

  it("rejects an unknown rule or kind and more than 12 rules", () => {
    const withField = (patch: object) => schema([{ ...countryField, options: [], ...patch }]);
    expect(ok(schemaRequest.response, withField({ kind: "weird" }))).toBe(false);
    expect(ok(schemaRequest.response, withField({ rules: [{ rule: "weird" }] }))).toBe(false);
    expect(
      ok(schemaRequest.response, withField({ rules: Array(13).fill({ rule: "required" }) })),
    ).toBe(false);
  });

  it("takes only the three known request options", () => {
    expect(ok(schemaRequest.request, { paymentMethodType: "card", billingCountry: "DE" })).toBe(
      true,
    );
    expect(ok(schemaRequest.request, { paymentMethodType: "card", extra: "x" })).toBe(false);
    expect(ok(schemaRequest.request, { paymentMethodType: "x".repeat(65) })).toBe(false);
  });
});

describe("field values", () => {
  it("caps entries at 32, keys at 64 and values at 512 on form.validate and session.confirm", () => {
    for (const [requestSchema, wrap] of [
      [validateRequest.request, (values: object) => ({ paymentMethodType: "card", values })],
      [confirmRequest, (fields: object) => ({ fields })],
    ] as const) {
      expect(ok(requestSchema, wrap(entries(32)))).toBe(true);
      expect(ok(requestSchema, wrap(entries(33)))).toBe(false);
      expect(ok(requestSchema, wrap({ ["k".repeat(64)]: "v" }))).toBe(true);
      expect(ok(requestSchema, wrap({ ["k".repeat(65)]: "v" }))).toBe(false);
      expect(ok(requestSchema, wrap({ k: "v".repeat(512) }))).toBe(true);
      expect(ok(requestSchema, wrap({ k: "v".repeat(513) }))).toBe(false);
      expect(ok(requestSchema, wrap({ k: 1 }))).toBe(false);
    }
  });

  it("keeps the worst case under the 32 KiB message cap", () => {
    const worst = entries(
      32,
      (i) => `${"k".repeat(60)}${String(i).padStart(4, "0")}`,
      "v".repeat(512),
    );
    expect(serializedLength({ values: worst })).toBeLessThan(24 * 1024);
  });
});

describe("form.validate reply", () => {
  it("allows code, optional rule and a generic message only", () => {
    const reply = validateRequest.response;
    expect(
      ok(reply, {
        email: { code: "field_invalid", rule: "email", message: "Enter a valid value." },
      }),
    ).toBe(true);
    expect(ok(reply, { email: { code: "field_invalid", message: "m", value: "x" } })).toBe(false);
    expect(ok(reply, { email: { code: "other", message: "m" } })).toBe(false);
  });
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function createLinks() {
  const { port1, port2 } = new MessageChannel();
  const host = createControllerLink(port1);
  const controller = createHostLink(port2);
  cleanups.push(() => {
    host.close();
    controller.close();
  });
  return { host, controller };
}

describe("host link round trips", () => {
  it("carries a 252-country form.schema reply", async () => {
    const { host, controller } = createLinks();
    const value = schema([countryField]);
    controller.handle("form.schema", () => value);
    await expect(host.request("form.schema", { paymentMethodType: "card" })).resolves.toEqual(
      value,
    );
  });

  it("carries form.validate values and drops a __proto__ key instead of letting it reach a prototype", async () => {
    const { host, controller } = createLinks();
    let seen: Record<string, string> = {};
    controller.handle("form.validate", ({ values }) => {
      seen = values;
      return { email: { code: "field_required", message: "This field is required." } };
    });
    const values = parseStringRecord('{"__proto__":"x","email":""}');
    const errors = await host.request("form.validate", { paymentMethodType: "card", values });
    expect(errors["email"]?.code).toBe("field_required");
    expect(Object.keys(seen)).toEqual(["email"]);
    expect(Object.getPrototypeOf(seen)).toBe(Object.prototype);
  });

  it("carries session.confirm fields", async () => {
    const { host, controller } = createLinks();
    let seen: unknown;
    controller.handle("session.confirm", (request) => {
      seen = request.fields;
      return {
        status: "succeeded",
        payment: { id: "p", status: "succeeded", amount: 1, kind: "payment" },
      };
    });
    await host.request("session.confirm", { fields: { email: "a@b.c" } });
    expect(seen).toEqual({ email: "a@b.c" });
  });
});

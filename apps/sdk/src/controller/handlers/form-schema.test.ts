// Tests for the form.schema and form.validate host-link handlers.
import { IntegrationError } from "@openpurchase/core/public";
import type { InternalFormSchema, SessionEngine } from "@openpurchase/core/session";
import ar from "@openpurchase/assets/locales/ar.forms.json";
import { describe, expect, it, vi } from "vitest";

import { createFormLabels } from "../messages/form-labels.js";
import { fakeEngine } from "../test-utils/fake-engine.js";
import { createFormSchemaHandler } from "./form-schema.js";
import { createFormValidateHandler } from "./form-validate.js";

const schema: InternalFormSchema = {
  version: 1,
  paymentMethodType: "card",
  requiresSecureCardFields: true,
  complete: true,
  fields: [
    {
      id: "billing.address.country",
      kind: "country",
      required: true,
      label: { text: "Country" },
      options: [{ value: "DE" }, { value: "AT" }],
      rules: [],
      scope: "billing",
    },
  ],
};

const engineWith = (parts: Partial<SessionEngine>): (() => SessionEngine) => {
  return () => fakeEngine(parts);
};

describe("createFormSchemaHandler", () => {
  it("localizes the engine's schema and passes only the given options", async () => {
    const formSchema = vi.fn().mockResolvedValue(schema);
    const handler = createFormSchemaHandler(engineWith({ formSchema }), () =>
      createFormLabels("ar"),
    );
    const result = await handler({ paymentMethodType: "card", billingCountry: "DE" });
    expect(formSchema).toHaveBeenCalledWith({ paymentMethodType: "card", billingCountry: "DE" });
    expect(result.fields[0]?.label).toBe(ar["billing.address.country"]);
    expect(result.fields[0]?.options?.map((option) => option.value)).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain('"text"');
  });

  it("throws before session.init", async () => {
    const handler = createFormSchemaHandler(
      () => undefined,
      () => createFormLabels("en"),
    );
    await expect(
      Promise.resolve().then(() => handler({ paymentMethodType: "card" })),
    ).rejects.toThrow(IntegrationError);
  });
});

describe("createFormValidateHandler", () => {
  it("adds the generic localized message to each error and never echoes a value", async () => {
    const validateForm = vi.fn().mockResolvedValue({
      "billing.address.city": { code: "field_required" },
      email: { code: "field_invalid", rule: "email" },
    });
    const handler = createFormValidateHandler(engineWith({ validateForm }), () =>
      createFormLabels("ar"),
    );
    const errors = await handler({
      paymentMethodType: "card",
      savedPaymentMethodId: "tok_1",
      values: { email: "SENTINEL_VALUE" },
    });
    expect(validateForm).toHaveBeenCalledWith({
      paymentMethodType: "card",
      savedPaymentMethodId: "tok_1",
      values: { email: "SENTINEL_VALUE" },
    });
    expect(errors).toEqual({
      "billing.address.city": { code: "field_required", message: ar["form.error.field_required"] },
      email: { code: "field_invalid", rule: "email", message: ar["form.error.field_invalid"] },
    });
    expect(JSON.stringify(errors)).not.toContain("SENTINEL_VALUE");
  });

  it("throws before session.init", async () => {
    const handler = createFormValidateHandler(
      () => undefined,
      () => createFormLabels("en"),
    );
    await expect(
      Promise.resolve().then(() => handler({ paymentMethodType: "card", values: {} })),
    ).rejects.toThrow(IntegrationError);
  });
});

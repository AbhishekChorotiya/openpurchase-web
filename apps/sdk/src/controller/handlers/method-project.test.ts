// Tests for the method form.project handler: the engine call, the ids the address element claims and the answer before session.init.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import type { FormApiSchema } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { fakeEngine } from "../fake-engine.fixtures.js";
import { createMethodProjectHandler } from "./method-project.js";

const schema: FormApiSchema = {
  version: 1,
  paymentMethodType: "card",
  requiresCardFields: true,
  complete: true,
  fields: [],
};

describe("createMethodProjectHandler", () => {
  const field = (id: string): FormApiSchema["fields"][number] => ({
    id,
    kind: "text",
    required: true,
    label: { text: id },
    rules: [],
    scope: "billing",
  });
  const methodSchema: FormApiSchema = {
    ...schema,
    paymentMethodType: "ideal",
    requiresCardFields: false,
    fields: [field("billing.email"), field("billing.address.city")],
  };
  const methodProjection = {
    schema: methodSchema,
    defaults: markSensitive({ "billing.email": "a@b.c", "billing.address.city": "Berlin" }),
  };

  it("asks the engine for the method's form, with the revealed country", async () => {
    const formProjection = vi.fn().mockResolvedValue(methodProjection);
    const handler = createMethodProjectHandler(
      () => fakeEngine({ formProjection }),
      () => new Set(),
    );
    const reply = await handler({
      category: "bank_redirect",
      type: "ideal",
      country: markSensitive("NL"),
      locale: "en",
    });
    expect(formProjection).toHaveBeenCalledWith({
      mode: "method",
      category: "bank_redirect",
      type: "ideal",
      country: "NL",
    });
    expect(reply.schema.fields.map((f) => f.id)).toEqual(["billing.email", "billing.address.city"]);
  });

  it("leaves out the ids the address element renders, in the schema and in the defaults", async () => {
    const formProjection = vi.fn().mockResolvedValue(methodProjection);
    const handler = createMethodProjectHandler(
      () => fakeEngine({ formProjection }),
      () => new Set(["billing.address.city"]),
    );
    const reply = await handler({ category: "bank_redirect", type: "ideal", locale: "en" });
    expect(reply.schema.fields.map((f) => f.id)).toEqual(["billing.email"]);
    expect(revealSensitive(reply.defaults)).toEqual({ "billing.email": "a@b.c" });
    expect(formProjection).toHaveBeenCalledWith({
      mode: "method",
      category: "bank_redirect",
      type: "ideal",
    });
  });

  it("answers an incomplete empty form for the method before session.init", async () => {
    const handler = createMethodProjectHandler(
      () => undefined,
      () => new Set(),
    );
    const reply = await handler({ category: "wallet", type: "paypal", locale: "en" });
    expect(reply.schema).toMatchObject({
      paymentMethodType: "paypal",
      requiresCardFields: false,
      complete: false,
      fields: [],
    });
  });
});

// Tests for the form.project handler: the engine call, the locale of the labels and the answer before session.init.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import type { InternalFormSchema } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import ar from "@openpurchase/assets/locales/ar.forms.json";
import { fakeEngine } from "../test-utils/fake-engine.js";
import { createFormProjectHandler, createMethodProjectHandler } from "./form-project.js";

const schema: InternalFormSchema = {
  version: 1,
  paymentMethodType: "card",
  requiresSecureCardFields: true,
  complete: true,
  dependsOnCountry: "billing.address.country",
  fields: [
    {
      id: "billing.address.country",
      kind: "country",
      required: true,
      label: { text: "Country" },
      options: [{ value: "DE" }, { value: "AT" }],
      rules: [],
      scope: "billing",
      layout: { row: "r1", weight: 2 },
    },
  ],
};

const projection = { schema, defaults: markSensitive({ "billing.address.city": "Berlin" }) };

describe("createFormProjectHandler", () => {
  it("passes the mode and the revealed country to the engine, and keeps the layout and defaults", async () => {
    const formProjection = vi.fn().mockResolvedValue(projection);
    const handler = createFormProjectHandler(() => fakeEngine({ formProjection }));
    const reply = await handler({ mode: "billing", country: markSensitive("DE"), locale: "en" });
    expect(formProjection).toHaveBeenCalledWith({ mode: "billing", country: "DE" });
    expect(reply.schema.fields[0]).toMatchObject({
      label: "Country",
      layout: { row: "r1", weight: 2 },
    });
    expect(revealSensitive(reply.defaults)).toEqual({ "billing.address.city": "Berlin" });
    expect(reply.messages.field_required).toBeTruthy();
  });

  it("sends no country key when the frame has none", async () => {
    const formProjection = vi.fn().mockResolvedValue(projection);
    await createFormProjectHandler(() => fakeEngine({ formProjection }))({
      mode: "billing",
      locale: "en",
    });
    expect(formProjection).toHaveBeenCalledWith({ mode: "billing" });
  });

  it("localizes the labels and the messages per request locale", async () => {
    const formProjection = vi.fn().mockResolvedValue(projection);
    const handler = createFormProjectHandler(() => fakeEngine({ formProjection }));
    const en = await handler({ mode: "billing", locale: "en" });
    const arabic = await handler({ mode: "billing", locale: "ar" });
    expect(arabic.messages.field_required).toBe(ar["form.error.field_required"]);
    expect(arabic.messages.field_required).not.toBe(en.messages.field_required);
    expect(arabic.schema.fields[0]?.options?.[0]?.label).not.toBe(
      en.schema.fields[0]?.options?.[0]?.label,
    );
  });

  it("answers an incomplete empty form before session.init, so the frame retries", async () => {
    const reply = await createFormProjectHandler(() => undefined)({
      mode: "billing",
      locale: "en",
    });
    expect(reply.schema).toMatchObject({ complete: false, fields: [] });
    expect(revealSensitive(reply.defaults)).toEqual({});
  });

  it("lets the engine's session_destroyed error through", async () => {
    const error = new Error("destroyed");
    const handler = createFormProjectHandler(() =>
      fakeEngine({ formProjection: vi.fn().mockRejectedValue(error) }),
    );
    await expect(handler({ mode: "billing", locale: "en" })).rejects.toBe(error);
  });
});

describe("createFormProjectHandler claims", () => {
  it("reports the ids the frame will render", async () => {
    const onProjected = vi.fn();
    const formProjection = vi.fn().mockResolvedValue(projection);
    await createFormProjectHandler(
      () => fakeEngine({ formProjection }),
      onProjected,
    )({
      mode: "billing",
      locale: "en",
    });
    expect(onProjected).toHaveBeenCalledWith(["billing.address.country"]);
  });
});

describe("createMethodProjectHandler", () => {
  const field = (id: string): InternalFormSchema["fields"][number] => ({
    id,
    kind: "text",
    required: true,
    label: { text: id },
    rules: [],
    scope: "billing",
  });
  const methodSchema: InternalFormSchema = {
    ...schema,
    paymentMethodType: "ideal",
    requiresSecureCardFields: false,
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
      requiresSecureCardFields: false,
      complete: false,
      fields: [],
    });
  });
});

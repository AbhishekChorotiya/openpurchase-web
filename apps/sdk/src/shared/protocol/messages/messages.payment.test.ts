// Tests for the payment frame's message schemas: strict shapes, caps, the selection key, the Sensitive brand and the options.
import { markSensitive, type NoSensitive } from "@openpurchase/core/lib";
import type { FormValues } from "@openpurchase/core/public";
import { describe, expect, it } from "vitest";
import type * as z from "zod/mini";

import {
  controllerToPayment,
  paymentToController,
  type SelectionKey,
} from "./sibling/controller-payment.js";
import { hostToPayment, paymentToHost } from "./host/host-payment.js";
import { paymentOptionsSchema } from "./host/payment-options.js";

const collect = controllerToPayment.requests["payment.collect"];
const secureCollect = controllerToPayment.requests["secure_input.collect"];
const showErrors = controllerToPayment.requests["payment.errors"];
const view = paymentToController.requests["payment.view"];
const project = paymentToController.requests["form.project"];
const changed = paymentToHost.events["payment.changed"];
const options = hostToPayment.events["element.options"];

const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const newCard: SelectionKey = { kind: "new", category: "card", type: "card" };
const savedKey: SelectionKey = { kind: "saved", id: "tok_1" };
const method = {
  type: "ideal",
  category: "bank_redirect",
  saveSupport: "no",
  experience: ["redirect"],
};
const viewMethod = { ...method, kind: "redirect" };
const saved = {
  id: "tok_1",
  type: "card",
  card: { last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired: false },
  isDefault: true,
  requiresCvc: true,
};

// A selection key, as `secure_input.collect` carries it.
const isSelectionKey = (selection: unknown): boolean =>
  ok(secureCollect.request, { flowId: "flow_1", parts: ["cardCvc"], selection });

describe("selection key", () => {
  it("names a saved method by id or a new one by its registry key", () => {
    expect(isSelectionKey(savedKey)).toBe(true);
    expect(isSelectionKey(newCard)).toBe(true);
    expect(isSelectionKey({ kind: "new", type: "ideal" })).toBe(false);
    expect(isSelectionKey({ kind: "saved", id: "x".repeat(201) })).toBe(false);
    expect(isSelectionKey({ ...newCard, extra: 1 })).toBe(false);
    expect(isSelectionKey({ kind: "other" })).toBe(false);
  });
});

describe("payment.collect", () => {
  it("takes a flow id and nothing else", () => {
    expect(ok(collect.request, { flowId: "flow_1" })).toBe(true);
    expect(ok(collect.request, { flowId: "x".repeat(65) })).toBe(false);
    expect(ok(collect.request, { flowId: "flow_1", validate: true })).toBe(false);
  });

  it("accepts the selection with its entries, not ready, and errors with or without a field", () => {
    const answer = {
      selection: newCard,
      values: { email: "a@b.c" },
      edited: [],
      saveRequested: false,
    };
    expect(ok(collect.response, answer)).toBe(true);
    expect(ok(collect.response, { notReady: true })).toBe(true);
    expect(ok(collect.response, { errors: [{ code: "field_required" }] })).toBe(true);
    expect(
      ok(collect.response, { errors: [{ field: "email", code: "field_invalid", rule: "email" }] }),
    ).toBe(true);
    expect(ok(collect.response, { errors: [{ code: "other" }] })).toBe(false);
    expect(ok(collect.response, { ...answer, extra: 1 })).toBe(false);
    expect(ok(collect.response, { ...answer, selection: undefined })).toBe(false);
  });

  it("rejects too many entries or an oversized value", () => {
    const values = (count: number, value = "v") =>
      Object.fromEntries([...Array(count).keys()].map((i) => [`k${i}`, value]));
    const answer = (entries: object) => ({
      selection: savedKey,
      values: entries,
      edited: [],
      saveRequested: false,
    });
    expect(ok(collect.response, answer(values(32)))).toBe(true);
    expect(ok(collect.response, answer(values(33)))).toBe(false);
    expect(ok(collect.response, answer(values(1, "v".repeat(513))))).toBe(false);
  });
});

describe("secure_input.collect on the payment link", () => {
  const request = { flowId: "flow_1", parts: ["cardCvc"], selection: savedKey };

  it("carries the selection key with the parts and refuses a request without it", () => {
    expect(ok(secureCollect.request, request)).toBe(true);
    expect(ok(secureCollect.request, { flowId: "flow_1", parts: ["cardCvc"] })).toBe(false);
    expect(ok(secureCollect.request, { ...request, extra: 1 })).toBe(false);
  });

  it("answers with the element's replies or not ready", () => {
    expect(ok(secureCollect.response, { parts: { cardCvc: "123" } })).toBe(true);
    expect(
      ok(secureCollect.response, { fieldErrors: [{ field: "cardCvc", code: "cvc_required" }] }),
    ).toBe(true);
    expect(ok(secureCollect.response, { notReady: true })).toBe(true);
    expect(ok(secureCollect.response, { parts: { cardCvc: "12345" } })).toBe(false);
  });
});

describe("payment.errors", () => {
  it("carries ids, codes and generic text, and a field may be absent", () => {
    expect(
      ok(showErrors.request, { errors: [{ code: "field_required", message: "Select a method." }] }),
    ).toBe(true);
    expect(
      ok(showErrors.request, {
        errors: [{ field: "email", code: "field_invalid", message: "Invalid." }],
      }),
    ).toBe(true);
    expect(ok(showErrors.request, { errors: [{ field: "email", code: "field_invalid" }] })).toBe(
      false,
    );
    expect(
      ok(showErrors.request, { errors: [{ code: "field_required", message: "m".repeat(257) }] }),
    ).toBe(false);
  });
});

describe("payment.view", () => {
  const body = {
    merchantName: "Shop",
    paymentKind: "payment",
    hasMandate: false,
    isGuest: false,
    methods: [viewMethod],
    saved: [saved],
  };

  it("accepts the supported methods and the masked saved list", () => {
    expect(ok(view.request, {})).toBe(true);
    expect(ok(view.response, body)).toBe(true);
    expect(ok(view.response, { ...body, merchantName: undefined })).toBe(false);
    expect(ok(view.response, { ...body, saved: [], methods: [] })).toBe(true);
  });

  it("takes the kind of each method, and only a known one", () => {
    expect(ok(view.response, { ...body, methods: [method] })).toBe(false);
    expect(ok(view.response, { ...body, methods: [{ ...method, kind: "unsupported" }] })).toBe(
      false,
    );
    for (const kind of ["card", "redirect", "wallet"]) {
      expect(ok(view.response, { ...body, methods: [{ ...method, kind }] })).toBe(true);
    }
  });

  it("is strict and capped", () => {
    expect(ok(view.response, { ...body, amount: 1 })).toBe(false);
    expect(ok(view.response, { ...body, paymentKind: "refund" })).toBe(false);
    expect(ok(view.response, { ...body, methods: Array(201).fill(viewMethod) })).toBe(false);
    expect(ok(view.response, { ...body, saved: [{ ...saved, extra: 1 }] })).toBe(false);
  });
});

describe("form.project on the payment link", () => {
  it("names the method by its registry key and takes a locale tag", () => {
    const request = { category: "bank_redirect", type: "ideal", locale: "en" };
    expect(ok(project.request, request)).toBe(true);
    expect(ok(project.request, { ...request, country: "NL" })).toBe(true);
    expect(ok(project.request, { category: "bank_redirect", locale: "en" })).toBe(false);
    expect(ok(project.request, { ...request, locale: "EN" })).toBe(false);
    expect(ok(project.request, { ...request, mode: "billing" })).toBe(false);
  });
});

describe("payment.changed", () => {
  const change = { complete: false, empty: true, selected: null, saveRequested: false };

  it("carries the selection or null, the tick and the first error", () => {
    expect(ok(changed, change)).toBe(true);
    expect(ok(changed, { ...change, selected: { type: "ideal" } })).toBe(true);
    expect(
      ok(changed, { ...change, selected: { type: "card", savedPaymentMethodId: "tok_1" } }),
    ).toBe(true);
    expect(
      ok(changed, {
        ...change,
        error: { code: "field_required", message: "Select a payment method." },
      }),
    ).toBe(true);
    expect(
      ok(changed, {
        ...change,
        error: { code: "field_invalid", field: "email", message: "Invalid." },
      }),
    ).toBe(true);
  });

  it("refuses a value, a brand or last4 and a missing key", () => {
    expect(ok(changed, { ...change, brand: "visa" })).toBe(false);
    expect(ok(changed, { ...change, selected: { type: "card", last4: "4242" } })).toBe(false);
    expect(ok(changed, { ...change, values: { email: "a@b.c" } })).toBe(false);
    expect(ok(changed, { complete: false, empty: true, saveRequested: false })).toBe(false);
    expect(ok(changed, { ...change, error: { code: "other", message: "x" } })).toBe(false);
  });
});

describe("payment options", () => {
  it("accepts every option, and `{}`", () => {
    expect(ok(options, {})).toBe(true);
    expect(
      ok(options, {
        layout: "accordion",
        order: ["card", "ideal"],
        include: ["card"],
        exclude: ["klarna"],
        savedPaymentMethods: "hide",
        saveConsent: "hidden",
        terms: "merchant-displayed",
        defaultValues: { email: "a@b.c" },
        readOnly: true,
      }),
    ).toBe(true);
  });

  it("refuses an unknown key or value, and oversized lists or defaults", () => {
    expect(ok(paymentOptionsSchema, { layout: "grid" })).toBe(false);
    expect(ok(paymentOptionsSchema, { terms: "hidden" })).toBe(false);
    expect(ok(paymentOptionsSchema, { fields: {} })).toBe(false);
    expect(ok(paymentOptionsSchema, { order: Array(65).fill("card") })).toBe(false);
    expect(ok(paymentOptionsSchema, { order: ["c".repeat(65)] })).toBe(false);
    expect(ok(paymentOptionsSchema, { defaultValues: { a: "v".repeat(513) } })).toBe(false);
  });
});

describe("host events", () => {
  it("takes the shared element events, the options and collapse", () => {
    expect(Object.keys(hostToPayment.events)).toEqual(
      expect.arrayContaining([
        "element.focus",
        "element.restore_focus",
        "element.configure",
        "element.options",
        "element.collapse",
      ]),
    );
    expect(ok(hostToPayment.events["element.collapse"], {})).toBe(true);
    expect(ok(hostToPayment.events["element.collapse"], { extra: 1 })).toBe(false);
  });
});

describe("sibling and host links", () => {
  const entries = markSensitive<FormValues>({ email: "a@b.c" });

  it("turns the collect response into `never` under NoSensitive, so a host link cannot send it", () => {
    type CollectResponse = z.input<typeof collect.response>;
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<CollectResponse> = {
      selection: newCard,
      values: entries,
      edited: [],
      saveRequested: false,
    };
    expect(rejected).toBeDefined();
  });
});

describe("element.strip", () => {
  const strip = hostToPayment.events["element.strip"];

  it("takes none alone, and pending and shown with the wallets", () => {
    expect(ok(strip, { state: "pending", wallets: ["google_pay"] })).toBe(true);
    expect(ok(strip, { state: "none" })).toBe(true);
    expect(ok(strip, { state: "shown", wallets: ["google_pay", "paypal"] })).toBe(true);
    expect(ok(strip, { state: "shown", wallets: [] })).toBe(true);
  });

  it("refuses pending or shown without wallets, wallets on none, an unknown wallet or state, and an extra key", () => {
    expect(ok(strip, { state: "pending" })).toBe(false);
    expect(ok(strip, { state: "shown" })).toBe(false);
    expect(ok(strip, { state: "none", wallets: ["paypal"] })).toBe(false);
    expect(ok(strip, { state: "shown", wallets: ["venmo"] })).toBe(false);
    expect(ok(strip, { state: "hidden" })).toBe(false);
    expect(ok(strip, { state: "pending", wallets: [], paypal: true })).toBe(false);
  });
});

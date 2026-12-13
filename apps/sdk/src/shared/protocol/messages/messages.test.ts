// Tests for the card-confirm message schemas and the rule that card data stays off host links.
import { markSensitive, type NoSensitive } from "@openpurchase/core/lib";
import type { CardDetails, SecureParts } from "@openpurchase/core/session";
import { describe, expect, it } from "vitest";
import type * as z from "zod/mini";

import { controllerToElement, elementToController } from "./controller-element.js";
import { controllerToHost, hostToController } from "./host-controller.js";
import { elementToHost, hostToElement } from "./host-element.js";

const collect = controllerToElement.requests["secure_input.collect"];
const confirm = hostToController.requests["session.confirm"];
const expectFrame = hostToController.requests["frame.expect"];
const changed = elementToHost.events["element.changed"];
const resize = elementToHost.events["element.resize"];

const card = { number: "4242424242424242", expiryMonth: "12", expiryYear: "2030", cvc: "123" }; // gitleaks:allow
const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" };

describe("frame.expect", () => {
  const frameId = `el_${"a".repeat(16)}`;
  const ok = { frameId, elementType: "card", isSavedCvc: false };

  it("requires an element frame id, a known type and the saved-cvc flag", () => {
    expect(expectFrame.request.safeParse(ok).success).toBe(true);
    for (const elementType of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"]) {
      expect(expectFrame.request.safeParse({ ...ok, elementType }).success).toBe(true);
    }
    expect(
      expectFrame.request.safeParse({ ...ok, elementType: "cardCvc", isSavedCvc: true }).success,
    ).toBe(true);
    expect(expectFrame.request.safeParse({ frameId, elementType: "card" }).success).toBe(false);
    expect(expectFrame.request.safeParse({ frameId, isSavedCvc: false }).success).toBe(false);
    expect(expectFrame.request.safeParse({ ...ok, elementType: "iban" }).success).toBe(false);
    expect(expectFrame.request.safeParse({ ...ok, frameId: `ov_${"a".repeat(16)}` }).success).toBe(
      false,
    );
    expect(expectFrame.request.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe("session.confirm", () => {
  it("accepts an optional returnUrl and rejects extra keys or a huge url", () => {
    expect(confirm.request.safeParse({}).success).toBe(true);
    expect(confirm.request.safeParse({ returnUrl: "https://m.example/done" }).success).toBe(true);
    expect(confirm.request.safeParse({ signal: {} }).success).toBe(false);
    expect(confirm.request.safeParse({ returnUrl: "x".repeat(2049) }).success).toBe(false);
  });

  it("accepts a saved payment method with an optional cvc frame id and nothing else", () => {
    const savedPaymentMethodId = "tok_1";
    const cvcFrameId = `el_${"b".repeat(16)}`;
    expect(confirm.request.safeParse({ paymentMethod: { savedPaymentMethodId } }).success).toBe(
      true,
    );
    expect(
      confirm.request.safeParse({ paymentMethod: { savedPaymentMethodId, cvcFrameId } }).success,
    ).toBe(true);
    for (const paymentMethod of [
      {},
      { savedPaymentMethodId: "t".repeat(201) },
      { savedPaymentMethodId, cvcFrameId: "123" },
      { savedPaymentMethodId, cvcFrameId: `ov_${"b".repeat(16)}` },
      { savedPaymentMethodId, cvc: "123" },
    ]) {
      expect(confirm.request.safeParse({ paymentMethod }).success).toBe(false);
    }
  });

  it("accepts a success result and a failure result with an error", () => {
    expect(confirm.response.safeParse({ status: "succeeded", payment }).success).toBe(true);
    const error = {
      type: "card_error",
      code: "card_declined",
      message: "Declined",
      isRetryable: false,
    };
    expect(
      confirm.response.safeParse({
        status: "failed",
        payment: { ...payment, status: "failed" },
        error,
      }).success,
    ).toBe(true);
  });

  it("rejects a failure status without an error and an unknown status", () => {
    expect(confirm.response.safeParse({ status: "failed", payment }).success).toBe(false);
    expect(confirm.response.safeParse({ status: "done", payment }).success).toBe(false);
  });
});

describe("secure_input.collect", () => {
  it("accepts a flow id and one to four known parts", () => {
    expect(collect.request.safeParse({ flowId: "flow_1", parts: ["cardNumber"] }).success).toBe(
      true,
    );
    expect(collect.request.safeParse({ flowId: "flow_1", parts: [] }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "flow_1" }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "flow_1", parts: ["pan"] }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "x".repeat(65), parts: ["cardCvc"] }).success).toBe(
      false,
    );
    expect(collect.request.safeParse({ flowId: "f", parts: ["cardCvc"], extra: 1 }).success).toBe(
      false,
    );
  });

  it("accepts a card", () => {
    expect(collect.response.safeParse({ card }).success).toBe(true);
  });

  it("rejects a card with an oversized string or an extra key", () => {
    expect(collect.response.safeParse({ card: { ...card, number: "4".repeat(33) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ card: { ...card, cvc: "12345" } }).success).toBe(false);
    expect(collect.response.safeParse({ card: { ...card, binPrefix: "424242" } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ card, extra: 1 }).success).toBe(false);
  });

  it("accepts the parts of a split element and rejects oversized values or extra keys", () => {
    const parts = {
      cardNumber: "4".repeat(16),
      cardExpiry: { month: "12", year: "2030" },
      cardCvc: "123",
      cardholderName: "Ada Lovelace",
    };
    expect(collect.response.safeParse({ parts }).success).toBe(true);
    expect(collect.response.safeParse({ parts: { cardCvc: "123" } }).success).toBe(true);
    expect(collect.response.safeParse({ parts: { cardCvc: "12345" } }).success).toBe(false);
    expect(collect.response.safeParse({ parts: { cardholderName: "n".repeat(129) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { cardNumber: "4".repeat(33) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { cardExpiry: { month: "1" } } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { binPrefix: "424242" } }).success).toBe(false);
    expect(collect.response.safeParse({ parts, card }).success).toBe(false);
  });

  it("accepts up to four field errors with validation codes only", () => {
    const fieldErrors = [{ field: "cardNumber", code: "card_number_invalid" }];
    expect(collect.response.safeParse({ fieldErrors }).success).toBe(true);
    expect(
      collect.response.safeParse({
        fieldErrors: [
          { field: "cardCvc", code: "cvc_required" },
          { field: "cardholderName", code: "field_required" },
          { field: "cardholderName", code: "field_invalid" },
        ],
      }).success,
    ).toBe(true);
    expect(
      collect.response.safeParse({ fieldErrors: [{ field: "cardNumber", code: "card_declined" }] })
        .success,
    ).toBe(false);
    expect(
      collect.response.safeParse({ fieldErrors: [{ field: "holder", code: "cvc_invalid" }] })
        .success,
    ).toBe(false);
    expect(
      collect.response.safeParse({ fieldErrors: Array.from({ length: 4 }, () => fieldErrors[0]) })
        .success,
    ).toBe(true);
    expect(
      collect.response.safeParse({ fieldErrors: Array.from({ length: 5 }, () => fieldErrors[0]) })
        .success,
    ).toBe(false);
  });
});

describe("field.state / field.context", () => {
  const state = elementToController.events["field.state"];
  const context = controllerToElement.events["field.context"];

  it("accepts a part with completeness and an optional brand, nothing else", () => {
    expect(state.safeParse({ field: "cardNumber", complete: true, brand: "visa" }).success).toBe(
      true,
    );
    expect(state.safeParse({ field: "cardCvc", complete: false }).success).toBe(true);
    expect(state.safeParse({ field: "card", complete: false }).success).toBe(false);
    expect(state.safeParse({ field: "cardNumber", complete: true, brand: "bitcoin" }).success).toBe(
      false,
    );
    expect(state.safeParse({ field: "cardNumber", complete: true, bin: "424242" }).success).toBe(
      false,
    );
  });

  it("bounds the cvc length to 3 or 4 and the brand to known networks", () => {
    expect(context.safeParse({}).success).toBe(true);
    expect(context.safeParse({ brand: "amex", cvcLength: 4 }).success).toBe(true);
    expect(context.safeParse({ cvcLength: 3 }).success).toBe(true);
    expect(context.safeParse({ cvcLength: 5 }).success).toBe(false);
    expect(context.safeParse({ cvcLength: 2 }).success).toBe(false);
    expect(context.safeParse({ brand: "bitcoin" }).success).toBe(false);
    expect(context.safeParse({ brand: "visa", binPrefix: "4242" }).success).toBe(false);
  });
});

describe("element.focus / element.advance", () => {
  it("carry no payload", () => {
    expect(hostToElement.events["element.focus"].safeParse({}).success).toBe(true);
    expect(hostToElement.events["element.focus"].safeParse({ x: 1 }).success).toBe(false);
    expect(elementToHost.events["element.advance"].safeParse({}).success).toBe(true);
    expect(elementToHost.events["element.advance"].safeParse({ typed: true }).success).toBe(false);
  });
});

describe("element.options / element.blur / element.clear", () => {
  const options = hostToElement.events["element.options"];

  it("options accepts every combination without brand and rejects the rest", () => {
    expect(options.safeParse({}).success).toBe(true);
    expect(
      options.safeParse({
        placeholder: "",
        disabled: true,
        autoAdvance: false,
        showBrandIcon: false,
      }).success,
    ).toBe(true);
    expect(options.safeParse({ brand: "amex" }).success).toBe(false);
    expect(options.safeParse({ nope: 1 }).success).toBe(false);
    expect(options.safeParse({ showBrandIcon: "yes" }).success).toBe(false);
    expect(options.safeParse({ placeholder: "x".repeat(65) }).success).toBe(false);
  });

  it("blur and clear carry no payload", () => {
    for (const name of ["element.blur", "element.clear"] as const) {
      expect(hostToElement.events[name].safeParse({}).success).toBe(true);
      expect(hostToElement.events[name].safeParse({ x: 1 }).success).toBe(false);
    }
  });
});

describe("snapshot caps", () => {
  const snapshot = controllerToHost.events["session.snapshot"];
  const method = {
    type: "card",
    category: "card",
    saveSupport: "yes",
    experience: ["sdk"],
  };
  const base = { id: "pay_1", state: "ready", payment, savedPaymentMethods: [] };

  it("rejects an over-long status and over-long payment method strings", () => {
    const ok = { ...base, paymentMethods: [method] };
    expect(snapshot.safeParse(ok).success).toBe(true);
    expect(
      snapshot.safeParse({ ...ok, payment: { ...payment, status: "x".repeat(65) } }).success,
    ).toBe(false);
    expect(
      snapshot.safeParse({ ...ok, paymentMethods: [{ ...method, type: "x".repeat(65) }] }).success,
    ).toBe(false);
    expect(
      snapshot.safeParse({ ...ok, paymentMethods: [{ ...method, banks: ["x".repeat(129)] }] })
        .success,
    ).toBe(false);
  });
});

describe("session.refresh / session.event / frame.focus", () => {
  const refresh = hostToController.requests["session.refresh"];
  const event = controllerToHost.events["session.event"];
  const focus = controllerToHost.events["frame.focus"];
  const error = { type: "api_error", code: "internal_error", message: "x", isRetryable: true };

  it("refresh takes no payload and answers with an optional error", () => {
    expect(refresh.request.safeParse({}).success).toBe(true);
    expect(refresh.request.safeParse({ signal: {} }).success).toBe(false);
    expect(refresh.response.safeParse({}).success).toBe(true);
    expect(refresh.response.safeParse({ error }).success).toBe(true);
    expect(refresh.response.safeParse({ error: "x" }).success).toBe(false);
  });

  it("the session event names the three types and carries nothing else", () => {
    for (const type of ["statuschange", "expire", "paymentmethodschange"]) {
      expect(event.safeParse({ type }).success).toBe(true);
    }
    expect(event.safeParse({ type: "error" }).success).toBe(false);
    expect(event.safeParse({ type: "statuschange", status: "x", previous: "y" }).success).toBe(
      false,
    );
    expect(event.safeParse({ type: "paymentmethodschange", savedPaymentMethods: [] }).success).toBe(
      false,
    );
  });

  it("frame.focus names an element frame", () => {
    expect(focus.safeParse({ frameId: `el_${"a".repeat(16)}` }).success).toBe(true);
    expect(focus.safeParse({ frameId: "nope" }).success).toBe(false);
  });
});

describe("session snapshot with saved payment methods", () => {
  const snapshot = controllerToHost.events["session.snapshot"];
  const saved = {
    id: "tok_1",
    type: "card",
    card: { brand: "visa", last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired: false }, // gitleaks:allow
    isDefault: true,
    requiresCvc: true,
  };
  const base = { id: "pay_1", state: "ready", payment, paymentMethods: [] };

  it("accepts masked saved methods, with and without a brand", () => {
    expect(snapshot.safeParse({ ...base, savedPaymentMethods: [saved] }).success).toBe(true);
    const unbranded = Object.fromEntries(
      Object.entries(saved.card).filter(([key]) => key !== "brand"),
    );
    expect(
      snapshot.safeParse({ ...base, savedPaymentMethods: [{ ...saved, card: unbranded }] }).success,
    ).toBe(true);
    expect(snapshot.safeParse({ ...base, savedPaymentMethods: [] }).success).toBe(true);
  });

  it("requires the list and rejects extra keys such as a card number", () => {
    expect(snapshot.safeParse(base).success).toBe(false);
    expect(
      snapshot.safeParse({ ...base, savedPaymentMethods: [{ ...saved, number: "4242" }] }).success,
    ).toBe(false);
    expect(
      snapshot.safeParse({
        ...base,
        savedPaymentMethods: [{ ...saved, card: { ...saved.card, cvc: "123" } }],
      }).success,
    ).toBe(false);
  });

  it("caps lengths, the month, the brand and the list size", () => {
    const withCard = (card: object) => ({
      ...base,
      savedPaymentMethods: [{ ...saved, card: { ...saved.card, ...card } }],
    });
    expect(snapshot.safeParse(withCard({ holderName: "n".repeat(129) })).success).toBe(false);
    expect(snapshot.safeParse(withCard({ nickname: "n".repeat(129) })).success).toBe(false);
    expect(snapshot.safeParse(withCard({ last4: "42424" })).success).toBe(false);
    expect(snapshot.safeParse(withCard({ expiryMonth: 13 })).success).toBe(false);
    expect(snapshot.safeParse(withCard({ expiryYear: 30 })).success).toBe(false);
    expect(snapshot.safeParse(withCard({ brand: "bitcoin" })).success).toBe(false);
    expect(
      snapshot.safeParse({ ...base, savedPaymentMethods: [{ ...saved, id: "t".repeat(201) }] })
        .success,
    ).toBe(false);
    expect(
      snapshot.safeParse({
        ...base,
        savedPaymentMethods: Array.from({ length: 201 }, () => saved),
      }).success,
    ).toBe(false);
  });
});

describe("payment.retrieve", () => {
  const retrieve = hostToController.requests["payment.retrieve"];
  const credential = {
    publishableKey: "pk_snd_x",
    apiBaseUrl: "https://api.example",
    locale: "en",
  };

  it("takes the credential fields and nothing else", () => {
    expect(
      retrieve.request.safeParse({ ...credential, clientSecret: "pay_1_secret_x" }).success,
    ).toBe(true);
    expect(retrieve.request.safeParse({ ...credential, sdkAuthorization: "a" }).success).toBe(true);
    expect(retrieve.request.safeParse({ ...credential, extra: 1 }).success).toBe(false);
    expect(retrieve.request.safeParse({ ...credential, locale: "x".repeat(36) }).success).toBe(
      false,
    );
  });

  it("answers with a confirm result or a bare error", () => {
    const error = { type: "api_error", code: "session_expired", message: "x", isRetryable: false };
    expect(retrieve.response.safeParse({ status: "succeeded", payment }).success).toBe(true);
    expect(retrieve.response.safeParse({ error }).success).toBe(true);
    expect(retrieve.response.safeParse({ status: "failed", payment }).success).toBe(false);
    expect(retrieve.response.safeParse({}).success).toBe(false);
  });
});

describe("element.changed / element.resize", () => {
  it("accepts the public change and rejects values, BIN or extra keys", () => {
    expect(changed.safeParse({ complete: false, empty: true }).success).toBe(true);
    expect(
      changed.safeParse({
        complete: false,
        empty: false,
        brand: "visa",
        error: { code: "cvc_incomplete", message: "Incomplete" },
      }).success,
    ).toBe(true);
    expect(changed.safeParse({ complete: false, empty: false, bin: "424242" }).success).toBe(false);
    expect(changed.safeParse({ complete: true, empty: false, brand: "bitcoin" }).success).toBe(
      false,
    );
    expect(
      changed.safeParse({
        complete: false,
        empty: false,
        error: { code: "cvc_incomplete", message: "x".repeat(513) },
      }).success,
    ).toBe(false);
  });

  it("bounds the height", () => {
    expect(resize.safeParse({ height: 44 }).success).toBe(true);
    expect(resize.safeParse({ height: -1 }).success).toBe(false);
    expect(resize.safeParse({ height: 100_000 }).success).toBe(false);
    expect(resize.safeParse({ height: 44.5 }).success).toBe(false);
  });
});

describe("host links never carry Sensitive", () => {
  const sensitive = markSensitive<CardDetails>({ ...card });

  it("turns the collect response into `never` under NoSensitive, so a host link cannot send it", () => {
    type CollectResponse = z.input<typeof collect.response>;
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<CollectResponse> = { card: sensitive };
    expect(rejected).toBeDefined();
  });

  it("turns the parts response into `never` under NoSensitive too", () => {
    type CollectResponse = z.input<typeof collect.response>;
    const parts = markSensitive<SecureParts>({ cardCvc: "123" });
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<CollectResponse> = { parts };
    expect(rejected).toBeDefined();
  });

  it("keeps every host message payload sendable", () => {
    type ConfirmResponse = NoSensitive<z.input<typeof confirm.response>>;
    const accepted: ConfirmResponse = { status: "succeeded", payment: payment as never };
    expect(accepted).toBeDefined();
  });
});

describe("navigate.request", () => {
  const navigate = controllerToHost.requests["navigate.request"];

  it("accepts a url with a known reason and rejects extra keys, other reasons or huge urls", () => {
    expect(
      navigate.request.safeParse({ url: "https://b.example/x", reason: "redirect_to_url" }).success,
    ).toBe(true);
    expect(
      navigate.request.safeParse({ url: "https://b.example/x", reason: "ddc_redirect" }).success,
    ).toBe(true);
    expect(
      navigate.request.safeParse({ url: "https://b.example/x", reason: "other" }).success,
    ).toBe(false);
    expect(
      navigate.request.safeParse({ url: "https://b.example/x", reason: "ddc_redirect", extra: 1 })
        .success,
    ).toBe(false);
    expect(
      navigate.request.safeParse({ url: "x".repeat(8193), reason: "ddc_redirect" }).success,
    ).toBe(false);
  });

  it("answers with exactly { accepted: boolean }", () => {
    expect(navigate.response.safeParse({ accepted: false }).success).toBe(true);
    expect(navigate.response.safeParse({ accepted: "yes" }).success).toBe(false);
    expect(navigate.response.safeParse({ accepted: true, url: "x" }).success).toBe(false);
  });
});

// Tests for the loader ↔ controller message schemas.
import type { NoSensitive } from "@openpurchase/core/lib";
import { describe, expect, it } from "vitest";
import type * as z from "zod/mini";

import { controllerToHost, hostToController } from "./messages.js";

const confirm = hostToController.requests["session.confirm"];
const expectFrame = hostToController.requests["frame.expect"];

const ovId = `ov_${"a".repeat(16)}`;
const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;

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

  it("accepts the address element", () => {
    expect(expectFrame.request.safeParse({ ...ok, elementType: "address" }).success).toBe(true);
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

  it("accepts a method that is not saved by type, with an optional save tick, and nothing else", () => {
    expect(confirm.request.safeParse({ paymentMethod: { type: "ideal" } }).success).toBe(true);
    expect(confirm.request.safeParse({ paymentMethod: { type: "card", save: true } }).success).toBe(
      true,
    );
    for (const paymentMethod of [
      { type: "t".repeat(65) },
      { type: "ideal", save: "yes" },
      { type: "ideal", savedPaymentMethodId: "tok_1" },
      { type: "ideal", cvcFrameId: `el_${"b".repeat(16)}` },
      { type: "ideal", fields: {} },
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

describe("session.nextAction", () => {
  const nextAction = hostToController.requests["session.nextAction"];

  it("takes no payload and answers with a confirm result", () => {
    expect(nextAction.request.safeParse({}).success).toBe(true);
    expect(nextAction.request.safeParse({ returnUrl: "https://m.example" }).success).toBe(false);
    expect(nextAction.response.safeParse({ status: "succeeded", payment }).success).toBe(true);
    expect(nextAction.response.safeParse({ status: "failed", payment }).success).toBe(false);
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

describe("host links never carry Sensitive", () => {
  it("keeps every host message payload sendable", () => {
    type ConfirmResponse = NoSensitive<z.input<typeof confirm.response>>;
    const accepted: ConfirmResponse = { status: "succeeded", payment };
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

describe("overlay announcements and requests", () => {
  it("overlay.expect names an overlay frame only", () => {
    const expectOverlay = hostToController.requests["overlay.expect"].request;
    expect(expectOverlay.safeParse({ frameId: ovId }).success).toBe(true);
    expect(expectOverlay.safeParse({ frameId: `el_${"a".repeat(16)}` }).success).toBe(false);
    expect(expectOverlay.safeParse({ frameId: ovId, extra: 1 }).success).toBe(false);
  });

  it("frame.expect still refuses an overlay id", () => {
    const expectFrameSchema = hostToController.requests["frame.expect"].request;
    expect(
      expectFrameSchema.safeParse({ frameId: ovId, elementType: "card", isSavedCvc: false })
        .success,
    ).toBe(false);
  });

  it("overlay.request carries a view type only; overlay.release is empty", () => {
    const request = controllerToHost.requests["overlay.request"].request;
    expect(request.safeParse({ view: "three_ds_challenge" }).success).toBe(true);
    expect(request.safeParse({ view: "redirect" }).success).toBe(true);
    expect(request.safeParse({ view: "wait" }).success).toBe(false);
    expect(request.safeParse({ view: "redirect", url: "https://x" }).success).toBe(false);
    expect(controllerToHost.events["overlay.release"].safeParse({}).success).toBe(true);
    expect(controllerToHost.events["overlay.release"].safeParse({ a: 1 }).success).toBe(false);
  });

  it("navigate.request accepts the frame_redirect reason", () => {
    const request = controllerToHost.requests["navigate.request"].request;
    for (const reason of ["redirect_to_url", "ddc_redirect", "frame_redirect"]) {
      expect(request.safeParse({ url: "https://x", reason }).success).toBe(true);
    }
    expect(request.safeParse({ url: "https://x", reason: "popup" }).success).toBe(false);
  });
});

// Boundary tests for the frame id patterns and length limits of the host-controller schemas.
describe("frame id patterns and limits", () => {
  const expectFrameSchema = hostToController.requests["frame.expect"].request;
  const expectOverlay = hostToController.requests["overlay.expect"].request;
  const confirmSchema = hostToController.requests["session.confirm"].request;
  const frameGone = hostToController.events["frame.gone"];
  const frameFocus = controllerToHost.events["frame.focus"];
  const navigate = controllerToHost.requests["navigate.request"].request;
  const snapshot = controllerToHost.events["session.snapshot"];

  const hex = (length: number) => "a".repeat(length);
  const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
    schema.safeParse(value).success;

  describe("frame id patterns", () => {
    it("element ids need the el_ prefix and 16 to 32 lowercase hex characters", () => {
      const base = { elementType: "card", isSavedCvc: false };
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${hex(16)}` })).toBe(true);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${hex(32)}` })).toBe(true);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${hex(15)}` })).toBe(false);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${hex(33)}` })).toBe(false);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${"A".repeat(16)}` })).toBe(false);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${"g".repeat(16)}` })).toBe(false);
      expect(ok(expectFrameSchema, { ...base, frameId: `xel_${hex(16)}` })).toBe(false);
      expect(ok(expectFrameSchema, { ...base, frameId: `el_${hex(16)}\n` })).toBe(false);
    });

    it("overlay ids need the ov_ prefix and 16 to 32 lowercase hex characters", () => {
      expect(ok(expectOverlay, { frameId: `ov_${hex(16)}` })).toBe(true);
      expect(ok(expectOverlay, { frameId: `ov_${hex(32)}` })).toBe(true);
      expect(ok(expectOverlay, { frameId: `ov_${hex(15)}` })).toBe(false);
      expect(ok(expectOverlay, { frameId: `ov_${hex(33)}` })).toBe(false);
      expect(ok(expectOverlay, { frameId: `el_${hex(16)}` })).toBe(false);
      expect(ok(expectOverlay, { frameId: `ov_${"A".repeat(16)}` })).toBe(false);
    });

    it("frame.gone and frame.focus take either prefix", () => {
      for (const schema of [frameGone, frameFocus]) {
        expect(ok(schema, { frameId: `el_${hex(16)}` })).toBe(true);
        expect(ok(schema, { frameId: `ov_${hex(32)}` })).toBe(true);
        expect(ok(schema, { frameId: `zz_${hex(16)}` })).toBe(false);
        expect(ok(schema, { frameId: `ov_${hex(15)}` })).toBe(false);
        expect(ok(schema, { frameId: `el_${hex(33)}` })).toBe(false);
      }
    });

    it("the saved-card cvc frame id takes element ids only", () => {
      const paymentMethod = (cvcFrameId: string) => ({
        paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId },
      });
      expect(ok(confirmSchema, paymentMethod(`el_${hex(16)}`))).toBe(true);
      expect(ok(confirmSchema, paymentMethod(`el_${hex(33)}`))).toBe(false);
      expect(ok(confirmSchema, paymentMethod(`ov_${hex(16)}`))).toBe(false);
    });
  });

  describe("length limits", () => {
    const snapshotPayment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" };
    const base = { id: "pay_1", state: "ready", payment: snapshotPayment, paymentMethods: [] };
    const saved = {
      id: "tok_1",
      type: "card",
      card: { last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired: false }, // gitleaks:allow
      isDefault: true,
      requiresCvc: true,
    };

    it("caps the saved payment method token id at 200", () => {
      const withId = (id: string) => ({ ...base, savedPaymentMethods: [{ ...saved, id }] });
      expect(ok(snapshot, withId("t".repeat(200)))).toBe(true);
      expect(ok(snapshot, withId("t".repeat(201)))).toBe(false);
      const confirmWith = (savedPaymentMethodId: string) => ({
        paymentMethod: { savedPaymentMethodId },
      });
      expect(ok(confirmSchema, confirmWith("t".repeat(200)))).toBe(true);
      expect(ok(confirmSchema, confirmWith("t".repeat(201)))).toBe(false);
    });

    it("caps the card holder name and nickname at 128", () => {
      const withCard = (card: object) => ({
        ...base,
        savedPaymentMethods: [{ ...saved, card: { ...saved.card, ...card } }],
      });
      for (const key of ["holderName", "nickname"]) {
        expect(ok(snapshot, withCard({ [key]: "n".repeat(128) }))).toBe(true);
        expect(ok(snapshot, withCard({ [key]: "n".repeat(129) }))).toBe(false);
      }
    });

    it("caps both method lists at 200 items", () => {
      const method = { type: "card", category: "card", saveSupport: "yes", experience: ["sdk"] };
      const lists = (paymentMethods: unknown[], savedPaymentMethods: unknown[]) => ({
        ...base,
        paymentMethods,
        savedPaymentMethods,
      });
      expect(ok(snapshot, lists(Array(200).fill(method), Array(200).fill(saved)))).toBe(true);
      expect(ok(snapshot, lists(Array(201).fill(method), []))).toBe(false);
      expect(ok(snapshot, lists([], Array(201).fill(saved)))).toBe(false);
    });

    it("caps the return url at 2048 and the navigate url at 8192", () => {
      expect(ok(confirmSchema, { returnUrl: "x".repeat(2048) })).toBe(true);
      expect(ok(confirmSchema, { returnUrl: "x".repeat(2049) })).toBe(false);
      const navigateTo = (url: string) => ({ url, reason: "ddc_redirect" });
      expect(ok(navigate, navigateTo("x".repeat(8192)))).toBe(true);
      expect(ok(navigate, navigateTo("x".repeat(8193)))).toBe(false);
    });
  });
});

describe("session.init response", () => {
  const init = hostToController.requests["session.init"].response;
  const snapshot = {
    id: "pay_1",
    state: "ready",
    payment,
    paymentMethods: [],
    savedPaymentMethods: [],
  };

  // The v1 reply is the bare snapshot: no tag is added, so a new variant must not change these bytes.
  it("parses the v1 snapshot back to the same bytes", () => {
    const parsed = init.safeParse(snapshot);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).toBe(JSON.stringify(snapshot));
  });

  it("is the schema of the session.snapshot event", () => {
    const withExtra = { ...snapshot, extra: 1 };
    expect(JSON.stringify(init.safeParse(withExtra).data)).toBe(
      JSON.stringify(controllerToHost.events["session.snapshot"].safeParse(withExtra).data),
    );
  });
});

const parses = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;
const opError = { type: "api_error", code: "internal_error", message: "x", isRetryable: true };

describe("session.initMethod", () => {
  const init = hostToController.requests["session.initMethod"];
  const request = {
    publishableKey: "pk_snd_x",
    sdkAuthorization: "sdk_token",
    apiBaseUrl: "https://api.example",
    locale: "en",
  };

  it("takes the page and the sdkAuthorization, and no client secret or other key", () => {
    expect(parses(init.request, request)).toBe(true);
    expect(parses(init.request, { ...request, clientSecret: "pay_1_secret_x" })).toBe(false);
    expect(parses(init.request, { ...request, profileId: "pro_1" })).toBe(false);
    expect(parses(init.request, { ...request, sdkAuthorization: undefined })).toBe(false);
  });

  it("answers with the id and state only, the same schema as the session.methodSnapshot event", () => {
    const snapshot = { id: "pms_1", state: "ready" };
    expect(parses(init.response, snapshot)).toBe(true);
    expect(JSON.stringify(init.response.safeParse({ ...snapshot, token: "token_1" }).data)).toBe(
      JSON.stringify(snapshot),
    );
    expect(parses(controllerToHost.events["session.methodSnapshot"], snapshot)).toBe(true);
    expect(parses(init.response, { id: "pms_1", state: "paused" })).toBe(false);
  });
});

describe("session.tokenize", () => {
  const tokenize = hostToController.requests["session.tokenize"];
  const stored = {
    paymentMethod: {
      token: "token_1",
      type: "card",
      card: { brand: "visa", last4: "4242", expiryMonth: "12", expiryYear: "2030" },
      storage: "persistent",
    },
  };

  it("accepts an empty request or the explicit consent, and nothing else", () => {
    expect(parses(tokenize.request, {})).toBe(true);
    expect(parses(tokenize.request, { consent: "accepted" })).toBe(true);
    for (const request of [
      { consent: true },
      { consent: "yes" },
      { consent: "accepted", returnUrl: "https://m.example" },
      { card: { number: "4242424242424242" } },
    ]) {
      expect(parses(tokenize.request, request)).toBe(false);
    }
  });

  it("accepts the stored card or an error, and drops what the allowlist does not name", () => {
    expect(parses(tokenize.response, stored)).toBe(true);
    expect(parses(tokenize.response, { error: opError })).toBe(true);
    const extra = { paymentMethod: { ...stored.paymentMethod, fingerprint: "fp_1", cvc: "123" } };
    expect(JSON.stringify(tokenize.response.safeParse(extra).data)).toBe(JSON.stringify(stored));
    expect(
      parses(tokenize.response, { paymentMethod: { ...stored.paymentMethod, storage: "x" } }),
    ).toBe(false);
    expect(
      parses(tokenize.response, { paymentMethod: { ...stored.paymentMethod, type: "wallet" } }),
    ).toBe(false);
  });

  it("caps the token, the last four digits and the expiry", () => {
    const card = (over: object) => ({
      paymentMethod: { ...stored.paymentMethod, card: { ...stored.paymentMethod.card, ...over } },
    });
    expect(parses(tokenize.response, card({ last4: "42421" }))).toBe(false);
    expect(parses(tokenize.response, card({ expiryMonth: "012" }))).toBe(false);
    expect(parses(tokenize.response, card({ expiryYear: "20300" }))).toBe(false);
    expect(
      parses(tokenize.response, {
        paymentMethod: { ...stored.paymentMethod, token: "t".repeat(201) },
      }),
    ).toBe(false);
  });
});

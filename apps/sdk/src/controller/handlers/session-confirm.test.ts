// Tests for the session.confirm host-link handler.
import ar from "@openpurchase/assets/locales/ar.forms.json";
import { revealSensitive } from "@openpurchase/core/lib";
import { IntegrationError, type OpError } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { createFormLabels } from "../messages/form-labels.js";
import { createFrameRegistry, type FrameRegistry } from "../registry/frame-registry.js";
import { createSessionConfirmHandler } from "./session-confirm.js";

const registry = createFrameRegistry();
const messages = () => createFormLabels("en");
const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;

function fakeEngine(confirm: SessionEngine["confirm"]): SessionEngine {
  return {
    confirm,
    refresh: vi.fn(),
    destroy: vi.fn(),
    sdkConfig: () => ({ status: "pending" }),
    formSchema: vi.fn(),
    validateForm: vi.fn(),
    snapshot: {} as SessionEngine["snapshot"],
  };
}

describe("createSessionConfirmHandler", () => {
  it("passes returnUrl to the engine and returns its result", async () => {
    const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
    const handler = createSessionConfirmHandler(() => fakeEngine(confirm), registry, messages);
    await expect(handler({ returnUrl: "https://m.example/done" })).resolves.toEqual({
      status: "succeeded",
      payment,
    });
    expect(confirm).toHaveBeenCalledWith({ returnUrl: "https://m.example/done" });
  });

  it("calls onSettled after the confirm resolved, and after it rejected", async () => {
    const onSettled = vi.fn();
    const ok = createSessionConfirmHandler(
      () => fakeEngine(() => Promise.resolve({ status: "succeeded", payment })),
      registry,
      messages,
      onSettled,
    );
    await ok({});
    expect(onSettled).toHaveBeenCalledOnce();
    const failing = createSessionConfirmHandler(
      () => fakeEngine(() => Promise.reject(new Error("boom"))),
      registry,
      messages,
      onSettled,
    );
    await expect(failing({})).rejects.toThrow("boom");
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it("passes no returnUrl key when the request has none", async () => {
    const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
    await createSessionConfirmHandler(() => fakeEngine(confirm), registry, messages)({});
    expect(confirm).toHaveBeenCalledWith({});
  });

  it("lets an IntegrationError from the engine through", async () => {
    const error = new IntegrationError("unknown_payment_method", "mount first");
    const handler = createSessionConfirmHandler(
      () => fakeEngine(() => Promise.reject(error)),
      registry,
      messages,
    );
    await expect(handler({})).rejects.toBe(error);
  });

  it("throws before session.init has created the engine", () => {
    expect(() => createSessionConfirmHandler(() => undefined, registry, messages)({})).toThrow(
      IntegrationError,
    );
  });

  describe("fields", () => {
    it("passes the fields as the form values and passes them on", async () => {
      const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
      await createSessionConfirmHandler(
        () => fakeEngine(confirm),
        registry,
        messages,
      )({
        fields: { "billing.address.city": "SENTINEL_CITY" },
      });
      const { forms } = confirm.mock.calls[0]?.[0] as { forms: { values: never } };
      expect(revealSensitive(forms.values)).toEqual({
        "billing.address.city": "SENTINEL_CITY",
      });
    });

    it("keeps an own __proto__ key as data", async () => {
      const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
      const fields = JSON.parse('{"__proto__":"x"}') as Record<string, string>;
      await createSessionConfirmHandler(() => fakeEngine(confirm), registry, messages)({ fields });
      const { forms } = confirm.mock.calls[0]?.[0] as { forms: { values: never } };
      const values = revealSensitive<Record<string, string>>(forms.values);
      expect(Object.hasOwn(values, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    });

    it("passes no forms key when the request has no fields", async () => {
      const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
      await createSessionConfirmHandler(() => fakeEngine(confirm), registry, messages)({});
      expect(confirm).toHaveBeenCalledWith({});
    });
  });

  describe("form field errors", () => {
    const failed = (field: string, code: "field_required" | "field_invalid") =>
      createSessionConfirmHandler(
        () =>
          fakeEngine(() =>
            Promise.resolve({
              status: "requires_payment_method",
              payment,
              error: { code, message: "Enter the name on the card.", field } as OpError,
            }),
          ),
        registry,
        () => createFormLabels("ar"),
      )({});

    it("carries the generic form message for a form field id", async () => {
      const required = await failed("billing.address.city", "field_required");
      expect(required.error?.message).toBe(ar["form.error.field_required"]);
      const invalid = await failed("email", "field_invalid");
      expect(invalid.error?.message).toBe(ar["form.error.field_invalid"]);
      expect(invalid.error?.field).toBe("email");
    });

    it("keeps the card name text for a secure field", async () => {
      const result = await failed("cardholderName", "field_required");
      expect(result.error?.message).toBe("Enter the name on the card.");
    });
  });

  describe("paymentMethod", () => {
    const linked = (type: "cardCvc" | "cardNumber", isSavedCvc: boolean, isLinked = true) => {
      const frames = createFrameRegistry();
      frames.expect("el_cvc", { type, isSavedCvc });
      if (isLinked) frames.link("el_cvc", { close: vi.fn() } as never);
      return frames;
    };
    const run = (frames: FrameRegistry, cvcFrameId?: string) => {
      const confirm = vi.fn().mockResolvedValue({ status: "succeeded", payment });
      const result = createSessionConfirmHandler(
        () => fakeEngine(confirm),
        frames,
        messages,
      )({
        paymentMethod: { savedPaymentMethodId: "tok_1", ...(cvcFrameId && { cvcFrameId }) },
      });
      return { confirm, result };
    };

    it("passes the saved id and a ref to a linked saved-card cvc frame", async () => {
      const { confirm, result } = run(linked("cardCvc", true), "el_cvc");
      await result;
      expect(confirm).toHaveBeenCalledWith({
        paymentMethod: { savedPaymentMethodId: "tok_1", cvc: "el_cvc" },
      });
    });

    it("passes no cvc when the host named none", async () => {
      const { confirm, result } = run(linked("cardCvc", true));
      await result;
      expect(confirm).toHaveBeenCalledWith({ paymentMethod: { savedPaymentMethodId: "tok_1" } });
    });

    it("rejects an unknown frame, a new-card cvc frame and a non-cvc frame", () => {
      for (const frames of [
        createFrameRegistry(),
        linked("cardCvc", false),
        linked("cardNumber", true),
      ]) {
        expect(() => run(frames, "el_cvc")).toThrow(
          expect.objectContaining({ code: "invalid_option" }) as Error,
        );
      }
    });

    it("rejects a saved-card cvc frame that has no live link", () => {
      expect(() => run(linked("cardCvc", true, false), "el_cvc")).toThrow(
        expect.objectContaining({ code: "required_field_missing" }) as Error,
      );
    });
  });
});

// Tests for the session.confirm host-link handler.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { IntegrationError } from "@openpurchase/core/public";
import type { ConfirmResult } from "@openpurchase/core/public";
import type { SessionEngine, SessionSnapshot } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { fakeWallets } from "../fake-engine.fixtures.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import { fakeElementLink } from "../fake-element-link.fixtures.js";
import { fakeFormLink } from "../fake-form-link.fixtures.js";
import { createFormCollect, type FormCollect } from "../providers/form-collect.js";
import { createPaymentCollect } from "../providers/payment-collect.js";
import { createFrameRegistry, type FrameRegistry } from "../registry/frame-registry.js";
import { createSelectionContext } from "../state/selection-context.js";
import { createSessionConfirmHandler } from "./session-confirm.js";
import { parseStringRecord } from "../../shared/matchers.fixtures.js";

const registry = createFrameRegistry();
const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;
const snapshot: SessionSnapshot = {
  id: "s1",
  state: "ready",
  payment,
  paymentMethods: [],
  savedPaymentMethods: [],
};

type ConfirmMock = ReturnType<typeof confirmMock>;

// A `confirm` that answers `result` and records its options.
function confirmMock(result?: ConfirmResult) {
  const confirm = vi.fn<SessionEngine["confirm"]>();
  if (result !== undefined) confirm.mockResolvedValue(result);
  return confirm;
}

// The forms a `confirm` was called with.
function sentForms(confirm: ConfirmMock) {
  const forms = confirm.mock.calls[0]?.[0]?.forms;
  if (forms === undefined) throw new Error("confirm was called without forms");
  return forms;
}

// The values a `confirm` was called with, revealed.
function sentValues(confirm: ConfirmMock) {
  const { values } = sentForms(confirm);
  if (values === undefined) throw new Error("confirm was called without values");
  return revealSensitive(values);
}

function fakeEngine(confirm: SessionEngine["confirm"]): SessionEngine {
  return {
    confirm,
    handleNextAction: vi.fn(),
    refresh: vi.fn(),
    destroy: vi.fn(),
    sdkConfig: () => ({ status: "pending" }),
    consentIntent: () => ({ hasMandate: false, isGuest: false }),
    formSchema: vi.fn(),
    formProjection: vi.fn(),
    validateForm: vi.fn(),
    wallets: fakeWallets(),
    snapshot: { getState: () => snapshot, subscribe: vi.fn() },
  };
}

const noForms: FormCollect = {
  collect: () => Promise.resolve(undefined),
  showErrors: () => Promise.resolve(undefined),
};

// The handler with the pieces a test does not care about filled in.
function handlerOf(
  getEngine: () => SessionEngine | undefined,
  frames: FrameRegistry,
  extra: {
    onSettled?: () => void;
    onCollecting?: (isCollecting: boolean) => void;
    forms?: FormCollect;
    focusFrame?: (id: string) => void;
  } = {},
) {
  return createSessionConfirmHandler({
    getEngine,
    registry: frames,
    forms: extra.forms ?? noForms,
    payments: createPaymentCollect({ registry: frames, nextId: () => "flow_1" }),
    selections: createSelectionContext(),
    logger: { log: vi.fn() },
    messages: (code) => `m:${code}`,
    formMessages: (code) => `f:${code}`,
    focusFrame: extra.focusFrame ?? vi.fn(),
    ...(extra.onSettled && { onSettled: extra.onSettled }),
    ...(extra.onCollecting && { onCollecting: extra.onCollecting }),
  });
}

describe("createSessionConfirmHandler", () => {
  it("passes returnUrl to the engine and returns its result", async () => {
    const confirm = confirmMock({ status: "succeeded", payment });
    const handler = handlerOf(() => fakeEngine(confirm), registry);
    await expect(handler({ returnUrl: "https://m.example/done" })).resolves.toEqual({
      status: "succeeded",
      payment,
    });
    expect(confirm).toHaveBeenCalledWith({ returnUrl: "https://m.example/done" });
  });

  it("calls onSettled after the confirm resolved, and after it rejected", async () => {
    const onSettled = vi.fn();
    const ok = handlerOf(
      () => fakeEngine(() => Promise.resolve({ status: "succeeded", payment })),
      registry,
      {
        onSettled,
      },
    );
    await ok({});
    expect(onSettled).toHaveBeenCalledOnce();
    const failing = handlerOf(() => fakeEngine(() => Promise.reject(new Error("boom"))), registry, {
      onSettled,
    });
    await expect(failing({})).rejects.toThrow("boom");
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it("tells the controller the confirm collects from its start until it settled, also when it failed", async () => {
    const onCollecting = vi.fn();
    const ok = handlerOf(
      () => fakeEngine(() => Promise.resolve({ status: "succeeded", payment })),
      registry,
      { onCollecting },
    );
    await ok({});
    expect(onCollecting.mock.calls).toEqual([[true], [false]]);
    const failing = handlerOf(() => fakeEngine(() => Promise.reject(new Error("boom"))), registry, {
      onCollecting,
    });
    await expect(failing({})).rejects.toThrow("boom");
    expect(onCollecting.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("asks the engine whether a confirm may start before collecting anything, and returns the engine's own refusal", async () => {
    const refusal = new IntegrationError("flow_in_progress", "a wallet sheet is open");
    // The engine's confirm answers the refusal; the handler collects nothing and never marks a collect.
    const confirm = vi.fn(() => Promise.reject(refusal));
    const startRefusal = vi.fn(() => "sheet" as const);
    const engine = { ...fakeEngine(confirm), wallets: fakeWallets({ startRefusal }) };
    const collect = vi.fn(() => Promise.resolve(undefined));
    const onCollecting = vi.fn();
    const handler = handlerOf(() => engine, registry, {
      onCollecting,
      forms: { collect, showErrors: () => Promise.resolve(undefined) },
    });
    await expect(handler({})).rejects.toBe(refusal);
    expect(startRefusal).toHaveBeenCalledWith("confirm");
    expect(confirm).toHaveBeenCalledExactlyOnceWith({});
    expect(collect).not.toHaveBeenCalled();
    expect(onCollecting).not.toHaveBeenCalled();
  });

  it("takes the next confirm once the one before it ended", async () => {
    const confirm = confirmMock({ status: "succeeded", payment });
    const handler = handlerOf(() => fakeEngine(confirm), registry);
    await handler({});
    await expect(handler({})).resolves.toMatchObject({ status: "succeeded" });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("answers flow_in_progress to a second confirm before it reads that confirm's choice", async () => {
    let finish: (value: ConfirmResult) => void = () => undefined;
    const handler = handlerOf(
      () => fakeEngine(() => new Promise((resolve) => (finish = resolve))),
      registry,
    );
    const first = handler({});
    await expect(handler({ paymentMethod: { type: "unlisted" } })).rejects.toMatchObject({
      code: "flow_in_progress",
    });
    finish({ status: "succeeded", payment });
    await first;
  });

  describe("while the session would refuse a start", () => {
    const refused = () => {
      const confirm = confirmMock({ status: "succeeded", payment });
      const startRefusal = vi.fn(() => "sheet" as const);
      const engine = { ...fakeEngine(confirm), wallets: fakeWallets({ startRefusal }) };
      return { confirm, handler: handlerOf(() => engine, registry) };
    };

    it("hands the engine's own refusal none of the request", async () => {
      const { confirm, handler } = refused();
      await handler({ returnUrl: "https://m.example/done", fields: { email: "a@b.co" } });
      expect(confirm).toHaveBeenCalledExactlyOnceWith({});
    });

    it("still refuses a choice that could never pay, before it asks", async () => {
      const { confirm, handler } = refused();
      await expect(handler({ paymentMethod: { type: "unlisted" } })).rejects.toMatchObject({
        code: "unknown_payment_method",
      });
      const listed = { type: "ideal", category: "bank_redirect", kind: "redirect" } as const;
      const engine = {
        ...fakeEngine(confirm),
        wallets: fakeWallets({ startRefusal: () => "sheet" }),
        snapshot: {
          getState: () => ({
            ...snapshot,
            paymentMethods: [{ ...listed, saveSupport: "no" as const, experience: [] }],
          }),
          subscribe: vi.fn(),
        },
      };
      await expect(
        handlerOf(() => engine, registry)({ paymentMethod: { type: "ideal" } }),
      ).rejects.toMatchObject({ code: "return_url_required" });
      expect(confirm).not.toHaveBeenCalled();
    });
  });

  it("passes no returnUrl key when the request has none", async () => {
    const confirm = confirmMock({ status: "succeeded", payment });
    await handlerOf(() => fakeEngine(confirm), registry)({});
    expect(confirm).toHaveBeenCalledWith({});
  });

  it("lets an IntegrationError from the engine through", async () => {
    const error = new IntegrationError("unknown_payment_method", "mount first");
    const handler = handlerOf(() => fakeEngine(() => Promise.reject(error)), registry);
    await expect(handler({})).rejects.toBe(error);
  });

  it("rejects before session.init has created the engine", async () => {
    await expect(handlerOf(() => undefined, registry)({})).rejects.toThrow(IntegrationError);
  });

  describe("fields", () => {
    it("passes the fields as the form values and passes them on", async () => {
      const confirm = confirmMock({ status: "succeeded", payment });
      await handlerOf(
        () => fakeEngine(confirm),
        registry,
      )({
        fields: { "billing.address.city": "SENTINEL_CITY" },
      });
      expect(sentValues(confirm)).toEqual({
        "billing.address.city": "SENTINEL_CITY",
      });
    });

    it("keeps an own __proto__ key as data", async () => {
      const confirm = confirmMock({ status: "succeeded", payment });
      const fields = parseStringRecord('{"__proto__":"x"}');
      await handlerOf(() => fakeEngine(confirm), registry)({ fields });
      const values = sentValues(confirm);
      expect(Object.hasOwn(values, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    });

    it("passes no forms key when the request has no fields and no form frame", async () => {
      const confirm = confirmMock({ status: "succeeded", payment });
      await handlerOf(() => fakeEngine(confirm), registry)({});
      expect(confirm).toHaveBeenCalledWith({});
    });
  });

  describe("address frame", () => {
    const refusedError = { field: "billing.address.city", code: "field_required" } as const;
    const succeeded: ConfirmResult = { status: "succeeded", payment };
    const forms = (parts: Partial<FormCollect>): FormCollect => ({ ...noForms, ...parts });
    const valuesOf = (confirm: ConfirmMock) => sentValues(confirm);

    it("lets the element win per id, and fields fill only the ids it does not render", async () => {
      const confirm = confirmMock(succeeded);
      await handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({
          collect: () =>
            Promise.resolve({
              kind: "values",
              values: markSensitive({ "billing.address.country": "DE" }),
              edited: ["billing.address.country"],
            }),
        }),
      })({
        fields: { "billing.address.country": "US", "shipping.address.zip": "10115" },
      });
      expect(valuesOf(confirm)).toEqual({
        "billing.address.country": "DE",
        "shipping.address.zip": "10115",
      });
    });

    it("asks the engine with the forms option, and no values, when a dead frame gave none", async () => {
      const confirm = confirmMock(succeeded);
      await handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({
          collect: () => Promise.resolve({ kind: "values", values: markSensitive({}), edited: [] }),
        }),
      })({});
      expect(valuesOf(confirm)).toEqual({});
    });

    it("does not let an own __proto__ key from the frame change the prototype", async () => {
      const confirm = confirmMock(succeeded);
      const values = parseStringRecord('{"__proto__":"x"}');
      await handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({
          collect: () =>
            Promise.resolve({ kind: "values", values: markSensitive(values), edited: [] }),
        }),
      })({});
      expect(Object.getPrototypeOf(valuesOf(confirm))).toBe(Object.prototype);
    });

    it("refuses with the frame's first error and focuses it, without calling the engine", async () => {
      const confirm = confirmMock();
      const focusFrame = vi.fn();
      const result = await handlerOf(() => fakeEngine(confirm), registry, {
        focusFrame,
        forms: forms({
          collect: () =>
            Promise.resolve({ kind: "errors", errors: [refusedError], frameId: "el_f" }),
        }),
      })({});
      expect(confirm).not.toHaveBeenCalled();
      expect(focusFrame).toHaveBeenCalledWith("el_f");
      expect(result).toMatchObject({
        status: "requires_payment_method",
        payment,
        error: { field: "billing.address.city", message: "f:field_required" },
      });
    });

    it("asks the address element without validation for a saved card, and sends only its non-blank entries", async () => {
      const confirm = confirmMock(succeeded);
      const collect = vi.fn().mockResolvedValue({
        kind: "values",
        values: markSensitive({ "billing.address.city": "Berlin", "billing.address.zip": " " }),
        edited: ["billing.address.city", "billing.address.zip"],
      });
      await handlerOf(() => fakeEngine(confirm), registry, { forms: forms({ collect }) })({
        paymentMethod: { savedPaymentMethodId: "tok_1" },
      });
      expect(collect).toHaveBeenCalledWith({ validate: false });
      expect(valuesOf(confirm)).toEqual({ "billing.address.city": "Berlin" });
      expect(sentForms(confirm).cleared).toEqual([]);
    });

    it("pays with a saved card although the frame did not answer, and never focuses it", async () => {
      const confirm = confirmMock(succeeded);
      const focusFrame = vi.fn();
      const result = await handlerOf(() => fakeEngine(confirm), registry, {
        focusFrame,
        forms: forms({ collect: () => Promise.resolve({ kind: "unavailable", frameId: "el_f" }) }),
      })({ paymentMethod: { savedPaymentMethodId: "tok_1" } });
      expect(result).toBe(succeeded);
      expect(focusFrame).not.toHaveBeenCalled();
    });

    it("keeps the request's fields for a saved card when the element left that id blank", async () => {
      const confirm = confirmMock(succeeded);
      await handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({
          collect: () =>
            Promise.resolve({
              kind: "values",
              values: markSensitive({ "billing.address.zip": "" }),
              edited: ["billing.address.zip"],
            }),
        }),
      })({
        paymentMethod: { savedPaymentMethodId: "tok_1" },
        fields: { "billing.address.zip": "99999" },
      });
      expect(valuesOf(confirm)).toEqual({ "billing.address.zip": "99999" });
    });

    it("refuses with a retryable error and focuses the frame when a live frame did not answer", async () => {
      const confirm = confirmMock();
      const focusFrame = vi.fn();
      const result = await handlerOf(() => fakeEngine(confirm), registry, {
        focusFrame,
        forms: forms({ collect: () => Promise.resolve({ kind: "unavailable", frameId: "el_f" }) }),
      })({ fields: { "billing.address.city": "SENTINEL_CITY" } });
      expect(confirm).not.toHaveBeenCalled();
      expect(focusFrame).toHaveBeenCalledWith("el_f");
      expect(result).toMatchObject({
        status: "requires_payment_method",
        error: { code: "field_invalid", isRetryable: true, message: "f:field_invalid" },
      });
      expect(JSON.stringify(result)).not.toContain("SENTINEL_CITY");
    });

    it("lets an emptied field win over fields and marks it cleared, and lets fields win over an untouched seed", async () => {
      const confirm = confirmMock(succeeded);
      await handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({
          collect: () =>
            Promise.resolve({
              kind: "values",
              values: markSensitive({
                "billing.address.line2": "",
                "billing.address.zip": "10115",
                "billing.address.city": "Berlin",
              }),
              edited: ["billing.address.line2"],
            }),
        }),
      })({
        fields: {
          "billing.address.line2": "Flat 4",
          "billing.address.zip": "99999",
        },
      });
      expect(valuesOf(confirm)).toEqual({
        "billing.address.line2": "",
        "billing.address.zip": "99999",
        "billing.address.city": "Berlin",
      });
      expect(sentForms(confirm).cleared).toEqual(["billing.address.line2"]);
    });

    it("shows the engine's refusal in the frame before the result returns, then focuses it", async () => {
      const order: string[] = [];
      const confirm = vi.fn<SessionEngine["confirm"]>((options) => {
        options?.forms?.onRefused?.([refusedError]);
        return Promise.resolve<ConfirmResult>({
          status: "requires_payment_method",
          payment,
          error: { type: "card_error", code: "card_declined", message: "x", isRetryable: true },
        });
      });
      const result = await handlerOf(() => fakeEngine(confirm), registry, {
        focusFrame: () => void order.push("focus"),
        forms: forms({
          collect: () => Promise.resolve({ kind: "values", values: markSensitive({}), edited: [] }),
          showErrors: async (errors) => {
            await Promise.resolve();
            order.push(`errors:${String(errors.length)}`);
            return "el_f";
          },
        }),
      })({});
      expect(order).toEqual(["errors:1", "focus"]);
      expect(result.status).toBe("requires_payment_method");
    });

    it("shows nothing for a result that is not a form refusal", async () => {
      const showErrors = vi.fn();
      await handlerOf(() => fakeEngine(confirmMock(succeeded)), registry, {
        forms: forms({
          collect: () => Promise.resolve({ kind: "values", values: markSensitive({}), edited: [] }),
          showErrors,
        }),
      })({});
      expect(showErrors).not.toHaveBeenCalled();
    });

    it("waits for the collect, so a confirm during a recompile gets the new entries", async () => {
      const confirm = confirmMock(succeeded);
      let answer: (value: Awaited<ReturnType<FormCollect["collect"]>>) => void = () => undefined;
      const pending = handlerOf(() => fakeEngine(confirm), registry, {
        forms: forms({ collect: () => new Promise((resolve) => (answer = resolve)) }),
      })({});
      await Promise.resolve();
      expect(confirm).not.toHaveBeenCalled();
      answer({
        kind: "values",
        values: markSensitive({ "billing.address.state": "CA" }),
        edited: [],
      });
      await pending;
      expect(valuesOf(confirm)).toEqual({ "billing.address.state": "CA" });
    });

    it("continues without entries when the frame is destroyed during the collect", async () => {
      const confirm = confirmMock(succeeded);
      const frames = createFrameRegistry();
      frames.expectForm("el_f");
      const link = fakeFormLink({
        request: vi.fn(() => Promise.reject(new RpcError("rpc_closed", "closed"))),
      });
      frames.linkForm("el_f", link);
      await handlerOf(() => fakeEngine(confirm), frames, {
        forms: createFormCollect({ registry: frames, nextId: () => "flow_1" }),
      })({});
      expect(valuesOf(confirm)).toEqual({});
    });
  });

  describe("paymentMethod", () => {
    const linked = (type: "cardCvc" | "cardNumber", isSavedCvc: boolean, isLinked = true) => {
      const frames = createFrameRegistry();
      frames.expect("el_cvc", { type, isSavedCvc });
      if (isLinked) frames.link("el_cvc", fakeElementLink());
      return frames;
    };
    const run = (frames: FrameRegistry, cvcFrameId?: string) => {
      const confirm = confirmMock({ status: "succeeded", payment });
      const result = handlerOf(
        () => fakeEngine(confirm),
        frames,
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

    it("rejects an unknown frame, a new-card cvc frame and a non-cvc frame", async () => {
      for (const frames of [
        createFrameRegistry(),
        linked("cardCvc", false),
        linked("cardNumber", true),
      ]) {
        await expect(run(frames, "el_cvc").result).rejects.toMatchObject({
          code: "invalid_option",
        });
      }
    });

    it("rejects a saved-card cvc frame that has no live link", async () => {
      await expect(run(linked("cardCvc", true, false), "el_cvc").result).rejects.toMatchObject({
        code: "required_field_missing",
      });
    });
  });
});

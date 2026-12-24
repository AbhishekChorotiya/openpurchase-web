// Tests for session.confirm with a payment element: the selection comes from the payment frame, is revalidated, and races end retryably.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import type { ConfirmResult } from "@openpurchase/core/public";
import type { ConfirmOptions, SessionEngine, SessionSnapshot } from "@openpurchase/core/session";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createControllerPaymentLink,
  createPaymentSiblingLink,
} from "../../shared/protocol/payment-links.js";
import { createFormCollect, type FormCollect } from "../providers/form-collect.js";
import { createPaymentCollect } from "../providers/payment-collect.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { createSelectionContext } from "../state/selection-context.js";
import { fakeElementLink } from "../fake-element-link.fixtures.js";
import { fakeEngine } from "../fake-engine.fixtures.js";
import { fakeFormLink } from "../fake-form-link.fixtures.js";
import { fakePaymentLink } from "../fake-payment-link.fixtures.js";
import { createSessionConfirmHandler } from "./session-confirm.js";

const payment = {
  id: "pay_1",
  status: "requires_payment_method",
  amount: 100,
  kind: "payment",
} as const;
const succeeded: ConfirmResult = { status: "succeeded", payment };

const method = (category: string, type: string, kind: "card" | "redirect" = "redirect") => ({
  category,
  type,
  kind,
  saveSupport: "no" as const,
  experience: ["redirect" as const],
});
const savedCard = (id: string, isExpired = false) => ({
  id,
  type: "card",
  card: { last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired },
  isDefault: false,
  requiresCvc: true,
});

function snapshotOf(over: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    id: "pay_1",
    state: "ready",
    payment: { ...payment, returnUrl: "https://m.example/done" },
    paymentMethods: [method("card", "card", "card"), method("bank_redirect", "ideal")],
    savedPaymentMethods: [savedCard("tok_1")],
    ...over,
  };
}

// The store hands out the same lists until a refresh replaces them, and the controller compares by identity.
const fixed = (over: Partial<SessionSnapshot> = {}): (() => SessionSnapshot) => {
  const snapshot = snapshotOf(over);
  return () => snapshot;
};

const NEW_CARD = { kind: "new", category: "card", type: "card" } as const;
const IDEAL = { kind: "new", category: "bank_redirect", type: "ideal" } as const;

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(
  options: {
    snapshot?: () => SessionSnapshot;
    collect?: () => unknown;
    forms?: Partial<FormCollect>;
    confirm?: (options: ConfirmOptions) => Promise<ConfirmResult>;
  } = {},
) {
  const registry = createFrameRegistry();
  registry.expectPayment("el_pay");
  const request = vi
    .fn()
    .mockImplementation((type: string) =>
      type === "payment.collect" ? Promise.resolve(options.collect?.()) : Promise.resolve({}),
    );
  const emit = vi.fn();
  const link = fakePaymentLink({ request: request, emit: emit });
  registry.linkPayment("el_pay", link);
  const selections = createSelectionContext();
  const seenSelections: unknown[] = [];
  const confirm = vi.fn<SessionEngine["confirm"]>((confirmOptions) => {
    seenSelections.push(selections.current());
    return options.confirm?.(confirmOptions ?? {}) ?? Promise.resolve(succeeded);
  });
  const snapshot = options.snapshot ?? fixed();
  const engine: SessionEngine = fakeEngine({
    confirm: confirm,
    snapshot: { getState: snapshot, subscribe: vi.fn() },
  });
  const collectForms = vi.fn(() => Promise.resolve(undefined));
  const forms: FormCollect = {
    collect: collectForms,
    showErrors: vi.fn(() => Promise.resolve(undefined)),
    ...options.forms,
  };
  const focusFrame = vi.fn();
  const onSettled = vi.fn();
  const logger = { log: vi.fn() };
  const handler = createSessionConfirmHandler({
    getEngine: () => engine,
    registry,
    forms,
    payments: createPaymentCollect({ registry, nextId: () => "flow_1" }),
    selections,
    logger,
    messages: (code) => `m:${code}`,
    formMessages: (code) => `f:${code}`,
    focusFrame,
    onSettled,
  });
  return {
    handler,
    registry,
    request,
    emit,
    confirm,
    collectForms,
    focusFrame,
    onSettled,
    logger,
    selections,
    seenSelections,
  };
}

const selected =
  (selection: object, over: object = {}) =>
  () => ({
    selection,
    values: markSensitive({}),
    edited: [],
    saveRequested: false,
    ...over,
  });
const typesOf = (mock: ReturnType<typeof vi.fn>): string[] =>
  mock.mock.calls.map((call) => String(call[0]));

const sentOf = (confirm: ReturnType<typeof setup>["confirm"]) => confirm.mock.calls[0]?.[0];
const valuesOf = (confirm: ReturnType<typeof setup>["confirm"]) =>
  revealSensitive<Record<string, string>>(sentOf(confirm)?.forms?.values ?? markSensitive({}));

describe("a new card chosen in the payment element", () => {
  it("pays without a method choice (the card elements' path), with the tick, and the frame owns the card parts", async () => {
    const { handler, confirm, collectForms, emit, seenSelections, selections, onSettled } = setup({
      collect: selected(NEW_CARD, { saveRequested: true }),
    });
    await expect(handler({})).resolves.toBe(succeeded);
    expect(sentOf(confirm)).toMatchObject({ saveConsent: { isChecked: true } });
    expect(sentOf(confirm)?.paymentMethod).toBeUndefined();
    expect(collectForms).toHaveBeenCalledWith({ validate: true });
    expect(seenSelections).toEqual([{ frameId: "el_pay", key: NEW_CARD }]);
    // Thawed and forgotten once settled.
    expect(typesOf(emit)).toEqual(["payment.settled"]);
    expect(selections.current()).toBeUndefined();
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("merges the frame's entries with the address element's, which wins for the ids it renders", async () => {
    const { handler, confirm } = setup({
      collect: selected(NEW_CARD, {
        values: markSensitive({ "billing.address.city": "FromPayment", "billing.phone": "1" }),
        edited: ["billing.address.city", "billing.phone"],
      }),
      forms: {
        collect: () =>
          Promise.resolve({
            kind: "values",
            values: markSensitive({ "billing.address.city": "FromAddress" }),
            edited: ["billing.address.city"],
          }),
      },
    });
    await handler({});
    expect(valuesOf(confirm)).toEqual({
      "billing.address.city": "FromAddress",
      "billing.phone": "1",
    });
  });
});

describe("a saved card chosen in the payment element", () => {
  it("names the saved id with the payment frame as its security code field, and asks the address element not to validate", async () => {
    const { handler, confirm, collectForms, seenSelections } = setup({
      collect: selected({ kind: "saved", id: "tok_1" }),
    });
    await handler({});
    expect(sentOf(confirm)?.paymentMethod).toEqual({
      savedPaymentMethodId: "tok_1",
      cvc: "el_pay",
    });
    expect(collectForms).toHaveBeenCalledWith({ validate: false });
    expect(seenSelections).toEqual([{ frameId: "el_pay", key: { kind: "saved", id: "tok_1" } }]);
  });

  it("is refused as unavailable, with no request, when the card expired after the pick", async () => {
    const { handler, confirm, focusFrame, logger } = setup({
      snapshot: fixed({ savedPaymentMethods: [savedCard("tok_1", true)] }),
      collect: selected({ kind: "saved", id: "tok_1" }),
    });
    const result = await handler({});
    expect(confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "requires_payment_method",
      error: { code: "payment_method_unavailable", isRetryable: true },
    });
    expect(focusFrame).toHaveBeenCalledWith("el_pay");
    // Public data only: never the saved id.
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain("tok_1");
  });
});

describe("a method chosen in the payment element", () => {
  it("sends its registry key, the frame's entries, and asks the address element not to validate", async () => {
    const { handler, confirm, collectForms } = setup({
      collect: selected(IDEAL, {
        values: markSensitive({ "billing.email": "a@b.c" }),
        edited: ["billing.email"],
      }),
    });
    await handler({});
    expect(sentOf(confirm)?.paymentMethod).toEqual({ category: "bank_redirect", type: "ideal" });
    expect(sentOf(confirm)?.saveConsent).toBeUndefined();
    expect(collectForms).toHaveBeenCalledWith({ validate: false });
    expect(valuesOf(confirm)).toEqual({ "billing.email": "a@b.c" });
  });

  it("throws return_url_required before any address collect or request", async () => {
    const { handler, confirm, collectForms } = setup({
      snapshot: fixed({ payment: payment }),
      collect: selected(IDEAL),
    });
    await expect(handler({})).rejects.toMatchObject({ code: "return_url_required" });
    expect(collectForms).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("takes the returnUrl of the request in place of the payment's", async () => {
    const { handler, confirm } = setup({
      snapshot: fixed({ payment: payment }),
      collect: selected(IDEAL),
    });
    await handler({ returnUrl: "https://m.example/back" });
    expect(sentOf(confirm)?.returnUrl).toBe("https://m.example/back");
  });

  it("refuses a method the SDK cannot confirm, and one the list no longer holds", async () => {
    for (const selection of [
      { kind: "new", category: "bank_debit", type: "sepa" },
      { kind: "new", category: "bank_redirect", type: "eps" },
    ]) {
      const { handler, confirm } = setup({ collect: selected(selection) });
      await expect(handler({})).resolves.toMatchObject({
        error: { code: "payment_method_unavailable", isRetryable: true },
      });
      expect(confirm).not.toHaveBeenCalled();
    }
  });
});

describe("the payment frame cannot speak", () => {
  it("refuses with a retryable field_invalid and focuses the frame when it is not ready", async () => {
    const { handler, confirm, focusFrame, onSettled, emit } = setup({
      collect: () => ({ notReady: true }),
    });
    const result = await handler({});
    expect(confirm).not.toHaveBeenCalled();
    expect(focusFrame).toHaveBeenCalledWith("el_pay");
    expect(result).toMatchObject({
      status: "requires_payment_method",
      error: { code: "field_invalid", isRetryable: true, message: "f:field_invalid" },
    });
    expect(onSettled).toHaveBeenCalledOnce();
    expect(typesOf(emit)).toEqual(["payment.settled"]);
  });

  it("returns the first error the frame found, with its field, and does not repeat a value", async () => {
    const { handler, confirm, focusFrame } = setup({
      collect: () => ({ errors: [{ field: "billing.email", code: "field_required" }] }),
    });
    const result = await handler({});
    expect(confirm).not.toHaveBeenCalled();
    expect(focusFrame).toHaveBeenCalledWith("el_pay");
    expect(result).toMatchObject({
      error: { code: "field_required", field: "billing.email", message: "f:field_required" },
    });
  });

  it("returns a field-less field_required for 'select a payment method'", async () => {
    const { handler } = setup({ collect: () => ({ errors: [{ code: "field_required" }] }) });
    const result = await handler({});
    expect(result).toMatchObject({ error: { code: "field_required" } });
    expect(result.status !== "succeeded" && result.error?.field).toBeUndefined();
  });

  it("is a retryable refusal when the frame rejects, and rethrows nothing from its side", async () => {
    const { handler, request } = setup();
    request.mockRejectedValue(new Error("SENTINEL_FRAME_FAILURE"));
    const result = await handler({});
    expect(result).toMatchObject({ error: { code: "field_invalid", isRetryable: true } });
    expect(JSON.stringify(result)).not.toContain("SENTINEL");
  });
});

describe("races", () => {
  it("refuses when a refresh replaced the lists between the collect and the POST", async () => {
    let snapshot = snapshotOf();
    const { handler, confirm, request, emit, focusFrame, logger } = setup({
      snapshot: () => snapshot,
      collect: selected(IDEAL),
      forms: {
        // The refresh lands while the address element answers; the method is still listed.
        collect: () => {
          snapshot = snapshotOf({ paymentMethods: [...snapshot.paymentMethods] });
          return Promise.resolve(undefined);
        },
      },
    });
    const result = await handler({});
    expect(confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "requires_payment_method",
      error: { code: "payment_method_unavailable", isRetryable: true },
    });
    // The frame is told to ask again, shown a generic error and focused; the log has the type and no key.
    expect(typesOf(emit)).toContain("payment.stale");
    expect(typesOf(request)).toContain("payment.errors");
    expect(focusFrame).toHaveBeenCalledWith("el_pay");
    expect(logger.log).toHaveBeenCalledWith("payment.confirm.selection_stale", {
      "openpurchase.payment_method.type": "ideal",
      saved: false,
    });
  });

  it("refuses when the chosen method is removed between the collect and the POST", async () => {
    let snapshot = snapshotOf();
    const { handler, confirm } = setup({
      snapshot: () => snapshot,
      collect: selected(IDEAL),
      forms: {
        collect: () => {
          snapshot = snapshotOf({ paymentMethods: [method("card", "card", "card")] });
          return Promise.resolve(undefined);
        },
      },
    });
    await expect(handler({})).resolves.toMatchObject({
      error: { code: "payment_method_unavailable" },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("does not pay when the lists are the ones the frame was asked about", async () => {
    const { handler, confirm } = setup({ collect: selected(IDEAL) });
    await handler({});
    expect(confirm).toHaveBeenCalledOnce();
  });
});

describe("explicit choices", () => {
  it("bypasses the payment frame for a method named by type, and resolves its category from the list", async () => {
    const { handler, confirm, request, collectForms } = setup();
    await handler({ paymentMethod: { type: "ideal" }, fields: { "billing.email": "a@b.c" } });
    expect(request).not.toHaveBeenCalled();
    expect(sentOf(confirm)?.paymentMethod).toEqual({ category: "bank_redirect", type: "ideal" });
    expect(collectForms).toHaveBeenCalledWith({ validate: false });
    expect(valuesOf(confirm)).toEqual({ "billing.email": "a@b.c" });
  });

  it("throws unknown_payment_method for a type the list does not hold once", async () => {
    const twice = {
      paymentMethods: [method("bank_debit", "sepa"), method("bank_transfer", "sepa")],
    };
    for (const snapshot of [fixed(), fixed(twice)]) {
      const { handler } = setup({ snapshot });
      await expect(handler({ paymentMethod: { type: "sepa" } })).rejects.toMatchObject({
        code: "unknown_payment_method",
      });
    }
  });

  it("throws return_url_required before any collect for a method by type", async () => {
    const { handler, collectForms } = setup({ snapshot: fixed({ payment }) });
    await expect(handler({ paymentMethod: { type: "ideal" } })).rejects.toMatchObject({
      code: "return_url_required",
    });
    expect(collectForms).not.toHaveBeenCalled();
  });

  it("answers a card by type from the payment frame's card panel, with the save flag", async () => {
    const { handler, confirm, seenSelections, request } = setup({ collect: selected(NEW_CARD) });
    await handler({ paymentMethod: { type: "card", save: true } });
    expect(sentOf(confirm)?.saveConsent).toEqual({ isChecked: true });
    expect(sentOf(confirm)?.paymentMethod).toBeUndefined();
    expect(seenSelections).toEqual([{ frameId: "el_pay", key: NEW_CARD }]);
    // The collect freezes the frame for the key; its card answers are released only for a frozen key.
    expect(typesOf(request)).toEqual(["payment.collect"]);
  });

  it("ends retryably when the key the host named is not the one on screen, before any card read", async () => {
    const { handler, confirm } = setup({ collect: selected(IDEAL) });
    const result = await handler({ paymentMethod: { type: "card" } });
    expect(result).toMatchObject({ error: { code: "payment_method_unavailable" } });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("refuses a second confirm while one runs, without thawing the first", async () => {
    let finish: (value: ConfirmResult) => void = () => undefined;
    const { handler, emit } = setup({
      collect: selected(IDEAL),
      confirm: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const first = handler({});
    await vi.waitFor(() => {
      expect(typesOf(emit)).toEqual([]);
    });
    await expect(handler({})).rejects.toMatchObject({ code: "flow_in_progress" });
    expect(typesOf(emit)).toEqual([]);
    finish(succeeded);
    await first;
    expect(typesOf(emit)).toEqual(["payment.settled"]);
  });

  it("accepts the payment frame as the security code field of a saved card, and names the key it must answer for", async () => {
    const { handler, confirm, seenSelections } = setup({
      collect: selected({ kind: "saved", id: "tok_1" }),
    });
    await handler({ paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId: "el_pay" } });
    expect(sentOf(confirm)?.paymentMethod).toEqual({
      savedPaymentMethodId: "tok_1",
      cvc: "el_pay",
    });
    expect(seenSelections).toEqual([{ frameId: "el_pay", key: { kind: "saved", id: "tok_1" } }]);
  });

  it("rejects a payment frame that has no live link as the security code field", async () => {
    const registry = createFrameRegistry();
    registry.expectPayment("el_pay");
    const handler = createSessionConfirmHandler({
      getEngine: () => fakeEngine({ snapshot: { getState: fixed(), subscribe: vi.fn() } }),
      registry,
      forms: { collect: vi.fn(), showErrors: vi.fn() },
      payments: createPaymentCollect({ registry, nextId: () => "f" }),
      selections: createSelectionContext(),
      logger: { log: vi.fn() },
      messages: (code) => code,
      formMessages: (code) => code,
      focusFrame: vi.fn(),
    });
    await expect(
      handler({ paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId: "el_pay" } }),
    ).rejects.toMatchObject({ code: "required_field_missing" });
  });
});

describe("a refusal from the engine", () => {
  const refuse =
    (...errors: { field: string; code: "field_required" }[]) =>
    (options: ConfirmOptions): Promise<ConfirmResult> => {
      options.forms?.onRefused?.(errors);
      return Promise.resolve({
        status: "requires_payment_method",
        payment,
        error: { type: "card_error", code: "card_declined", message: "x", isRetryable: true },
      });
    };

  it("goes to the address frame for the ids it renders and to the payment frame for the rest, focusing the first", async () => {
    const showAddress = vi.fn(() => Promise.resolve("el_addr"));
    const { handler, registry, request, focusFrame } = setup({
      collect: selected(NEW_CARD),
      forms: { showErrors: showAddress },
      confirm: refuse(
        { field: "billing.address.city", code: "field_required" },
        { field: "billing.phone", code: "field_required" },
      ),
    });
    registry.expectForm("el_addr");
    registry.linkForm("el_addr", fakeFormLink());
    registry.setClaim("el_addr", ["billing.address.city"]);
    await handler({});
    expect(showAddress).toHaveBeenCalledWith(
      [{ field: "billing.address.city", code: "field_required" }],
      expect.any(Function),
    );
    expect(request).toHaveBeenCalledWith(
      "payment.errors",
      { errors: [{ field: "billing.phone", code: "field_required", message: "f:field_required" }] },
      { timeoutMs: 2000 },
    );
    expect(focusFrame).toHaveBeenCalledExactlyOnceWith("el_addr");
  });

  it("falls back to the payment frame for an id no frame renders, and focuses it", async () => {
    const showAddress = vi.fn();
    const { handler, request, focusFrame } = setup({
      collect: selected(IDEAL),
      forms: { showErrors: showAddress },
      confirm: refuse({ field: "billing.address.state", code: "field_required" }),
    });
    await handler({});
    expect(showAddress).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith(
      "payment.errors",
      {
        errors: [
          { field: "billing.address.state", code: "field_required", message: "f:field_required" },
        ],
      },
      { timeoutMs: 2000 },
    );
    expect(focusFrame).toHaveBeenCalledExactlyOnceWith("el_pay");
  });
});

describe("what a stale pick does, in order", () => {
  const stale = (over: Parameters<typeof setup>[0] = {}) =>
    setup({
      snapshot: fixed({ savedPaymentMethods: [savedCard("tok_1", true)] }),
      collect: selected({ kind: "saved", id: "tok_1" }),
      ...over,
    });

  it("asks the frame again, shows the error, focuses it once shown, and only then thaws it", async () => {
    const steps: string[] = [];
    const harness = stale();
    harness.emit.mockImplementation((type: string) => steps.push(type));
    harness.focusFrame.mockImplementation(() => steps.push("focus"));
    harness.request.mockImplementation(async (type: string) => {
      if (type === "payment.collect") {
        return {
          selection: { kind: "saved", id: "tok_1" },
          values: markSensitive({}),
          edited: [],
          saveRequested: false,
        };
      }
      await Promise.resolve();
      steps.push(type);
      return {};
    });
    await harness.handler({});
    expect(steps).toEqual(["payment.stale", "payment.errors", "focus", "payment.settled"]);
    expect(harness.logger.log).toHaveBeenCalledWith("payment.confirm.selection_stale", {
      "openpurchase.payment_method.type": "card",
      saved: true,
    });
  });

  it("forgets the frozen selection before the frame is told to thaw", async () => {
    const harness = setup({ collect: selected(NEW_CARD) });
    const atThaw: unknown[] = [];
    harness.emit.mockImplementation(() => atThaw.push(harness.selections.current()));
    await harness.handler({});
    expect(harness.seenSelections).toEqual([{ frameId: "el_pay", key: NEW_CARD }]);
    expect(atThaw).toEqual([undefined]);
  });

  it.each([
    { list: "methods", keep: "saved" },
    { list: "saved cards", keep: "methods" },
  ])("is stale when only the list of $list was replaced", async ({ keep }) => {
    const first = snapshotOf();
    let snapshot = first;
    const { handler, confirm } = setup({
      snapshot: () => snapshot,
      collect: selected(IDEAL),
      forms: {
        collect: () => {
          snapshot =
            keep === "saved"
              ? { ...first, paymentMethods: [...first.paymentMethods] }
              : { ...first, savedPaymentMethods: [...first.savedPaymentMethods] };
          return Promise.resolve(undefined);
        },
      },
    });
    await expect(handler({})).resolves.toMatchObject({
      error: { code: "payment_method_unavailable" },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("is stale for an explicit choice too, when a list was replaced before the call", async () => {
    let snapshot = snapshotOf();
    const { handler, confirm } = setup({
      snapshot: () => snapshot,
      collect: selected(NEW_CARD),
      forms: {
        collect: () => {
          snapshot = snapshotOf();
          return Promise.resolve(undefined);
        },
      },
    });
    await expect(handler({ paymentMethod: { type: "card" } })).resolves.toMatchObject({
      error: { code: "payment_method_unavailable" },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    {
      title: "a wallet, which the frame's form cannot pay",
      methods: [{ ...method("wallet", "google_pay"), kind: "wallet" as const }],
      selection: { kind: "new", category: "wallet", type: "google_pay" },
    },
    {
      title: "a type listed under another category only",
      methods: [method("bank_debit", "sepa")],
      selection: { kind: "new", category: "bank_transfer", type: "sepa" },
    },
  ])("is stale for $title", async ({ methods, selection }) => {
    const { handler, confirm } = setup({
      snapshot: fixed({ paymentMethods: methods }),
      collect: selected(selection),
    });
    await expect(handler({})).resolves.toMatchObject({
      error: { code: "payment_method_unavailable" },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("is stale when the frame shows another saved card than the one the host named", async () => {
    const { handler, confirm } = setup({
      snapshot: fixed({ savedPaymentMethods: [savedCard("tok_1"), savedCard("tok_2")] }),
      collect: selected({ kind: "saved", id: "tok_2" }),
    });
    await expect(
      handler({ paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId: "el_pay" } }),
    ).resolves.toMatchObject({ error: { code: "payment_method_unavailable" } });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("whose entries are sent and whose frame is asked", () => {
  it("sends the frame's entries with an explicit choice the frame answers for", async () => {
    const { handler, confirm } = setup({
      collect: selected(NEW_CARD, {
        values: markSensitive({ "billing.email": "a@b.co" }),
        edited: ["billing.email"],
      }),
    });
    await handler({ paymentMethod: { type: "card" } });
    expect(valuesOf(confirm)).toEqual({ "billing.email": "a@b.co" });
  });

  it("keeps what either frame says the customer edited", async () => {
    const { handler, confirm } = setup({
      collect: selected(NEW_CARD, {
        values: markSensitive({ "billing.phone": "" }),
        edited: ["billing.phone"],
      }),
      forms: {
        collect: () =>
          Promise.resolve({
            kind: "values",
            values: markSensitive({ "billing.address.city": "" }),
            edited: ["billing.address.city"],
          }),
      },
    });
    await handler({ fields: { "billing.phone": "1", "billing.address.city": "Berlin" } });
    expect(valuesOf(confirm)).toEqual({ "billing.phone": "", "billing.address.city": "" });
    expect(sentOf(confirm)?.forms?.cleared).toEqual(["billing.phone", "billing.address.city"]);
  });

  it("does not ask the payment frame about a saved card whose code has its own element", async () => {
    const harness = setup();
    harness.registry.expect("el_cvc", { type: "cardCvc", isSavedCvc: true });
    harness.registry.link("el_cvc", fakeElementLink());
    await harness.handler({
      paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId: "el_cvc" },
    });
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.seenSelections).toEqual([undefined]);
  });

  it("returns the first of the frame's errors", async () => {
    const { handler } = setup({
      collect: () => ({
        errors: [
          { field: "billing.email", code: "field_invalid" },
          { field: "billing.phone", code: "field_required" },
        ],
      }),
    });
    await expect(handler({})).resolves.toMatchObject({
      error: { code: "field_invalid", field: "billing.email" },
    });
  });
});

describe("where a mixed refusal from the engine goes", () => {
  const address = { field: "billing.address.city", code: "field_required" } as const;
  const own = { field: "billing.phone", code: "field_required" } as const;

  async function run(errors: (typeof address | typeof own)[]) {
    const harness = setup({
      collect: selected(NEW_CARD),
      forms: { showErrors: vi.fn(() => Promise.resolve("el_addr")) },
      confirm: (options) => {
        options.forms?.onRefused?.(errors);
        return Promise.resolve(succeeded);
      },
    });
    harness.registry.expectForm("el_addr");
    harness.registry.linkForm("el_addr", fakeFormLink());
    harness.registry.setClaim("el_addr", [address.field]);
    await harness.handler({});
    return harness;
  }

  it("leaves the payment frame alone when the address frame renders every refused id", async () => {
    const { request, focusFrame } = await run([address]);
    expect(typesOf(request)).toEqual(["payment.collect"]);
    expect(focusFrame).toHaveBeenCalledExactlyOnceWith("el_addr");
  });

  it("focuses the payment frame when the first refused id is its own", async () => {
    const { focusFrame } = await run([own, address]);
    expect(focusFrame).toHaveBeenCalledExactlyOnceWith("el_pay");
  });
});

describe("timing, with the real link and a fake clock", () => {
  function realSetup() {
    const registry = createFrameRegistry();
    registry.expectPayment("el_pay");
    const { port1, port2 } = new MessageChannel();
    const link = createPaymentSiblingLink(port1);
    const frame = createControllerPaymentLink(port2);
    cleanups.push(() => {
      link.close();
      frame.close();
    });
    registry.linkPayment("el_pay", link);
    const confirm = vi.fn().mockResolvedValue(succeeded);
    const handler = createSessionConfirmHandler({
      getEngine: () =>
        fakeEngine({
          confirm,
          snapshot: { getState: fixed(), subscribe: vi.fn() },
        }),
      registry,
      forms: createFormCollect({ registry, nextId: () => "f" }),
      payments: createPaymentCollect({ registry, nextId: () => "flow_1" }),
      selections: createSelectionContext(),
      logger: { log: vi.fn() },
      messages: (code) => `m:${code}`,
      formMessages: (code) => `f:${code}`,
      focusFrame: vi.fn(),
    });
    return { handler, frame, confirm };
  }

  // The frame's handler runs on a real message turn; the clock moves only once the request has arrived.
  function arrived(
    frame: ReturnType<typeof realSetup>["frame"],
    answer: () => Promise<{ readonly notReady: true }>,
  ) {
    let signal: () => void = () => undefined;
    const received = new Promise<void>((resolve) => (signal = resolve));
    frame.handle("payment.collect", async () => {
      signal();
      return await answer();
    });
    return received;
  }

  it("is a retryable refusal when the frame answers notReady after its 3 s wait", async () => {
    vi.useFakeTimers();
    const { handler, frame, confirm } = realSetup();
    const received = arrived(frame, async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return { notReady: true };
    });
    const pending = handler({});
    await received;
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toMatchObject({
      error: { code: "field_invalid", isRetryable: true },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("is a retryable refusal when the controller's 5 s timeout fires before the frame answers", async () => {
    vi.useFakeTimers();
    const { handler, frame, confirm } = realSetup();
    const received = arrived(
      frame,
      () => new Promise<{ readonly notReady: true }>(() => undefined),
    );
    const pending = handler({});
    await received;
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toMatchObject({
      error: { code: "field_invalid", isRetryable: true },
    });
    expect(confirm).not.toHaveBeenCalled();
  });
});

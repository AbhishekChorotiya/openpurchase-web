// Tests for the payment.view handler: the supported methods, the masked saved list and the intent flags.
import type { SavedPaymentMethod } from "@openpurchase/core/public";
import type { SessionSnapshot } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { fakeEngine } from "../fake-engine.fixtures.js";
import { createPaymentViewHandler } from "./payment-view.js";

type Listed = SessionSnapshot["paymentMethods"][number];

const method = (category: string, type: string, kind: Listed["kind"] = "redirect"): Listed => ({
  category,
  type,
  kind,
  saveSupport: "no",
  experience: ["redirect"],
  banks: ["ing"],
});
const saved: SavedPaymentMethod = {
  id: "tok_1",
  type: "card",
  card: { last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired: false },
  isDefault: true,
  requiresCvc: false,
};
const payment = {
  id: "pay_1",
  status: "requires_payment_method",
  amount: 1,
  kind: "setup",
} as const;

function setup(paymentMethods: Listed[], merchantName?: string) {
  const logger = { log: vi.fn() };
  const state = {
    id: "pay_1",
    state: "ready" as const,
    payment: { ...payment, ...(merchantName !== undefined && { merchantName }) },
    paymentMethods,
    savedPaymentMethods: [saved],
  };
  const engine = fakeEngine({
    snapshot: { getState: () => state, subscribe: vi.fn() },
    consentIntent: () => ({ hasMandate: true, isGuest: false }),
  });
  return { view: createPaymentViewHandler(() => engine, logger), logger };
}

describe("createPaymentViewHandler", () => {
  it("lists the card and the registry methods, with the intent flags and the saved list", () => {
    const { view } = setup(
      [method("card", "card", "card"), method("bank_redirect", "ideal")],
      "Acme",
    );
    expect(view()).toEqual({
      merchantName: "Acme",
      paymentKind: "setup",
      hasMandate: true,
      isGuest: false,
      methods: [method("card", "card", "card"), method("bank_redirect", "ideal")],
      saved: [saved],
    });
  });

  it("leaves out a method the SDK cannot confirm, and logs the count once per change", () => {
    const { view, logger } = setup([
      method("card", "card", "card"),
      method("bank_debit", "sepa", "unsupported"),
      // A wallet is the strip's, not the frame's.
      method("wallet", "apple_pay", "wallet"),
      // The type exists in the registry under another category only.
      method("wallet", "ideal", "unsupported"),
    ]);
    expect(view().methods.map(({ type }) => type)).toEqual(["card"]);
    view();
    expect(logger.log).toHaveBeenCalledExactlyOnceWith("payment_element.method_unsupported", {
      count: 3,
    });
  });

  it("sends each method's kind, so the frame never compares a category", () => {
    const { view } = setup([method("card", "card", "card"), method("wallet", "paypal")]);
    expect(view().methods.map(({ kind }) => kind)).toEqual(["card", "redirect"]);
  });

  it("logs nothing when every listed method is supported", () => {
    const { view, logger } = setup([method("card", "card", "card")]);
    view();
    expect(logger.log).not.toHaveBeenCalled();
  });

  it("sends no merchantName key when the payment has none", () => {
    const { view } = setup([method("card", "card", "card")]);
    expect("merchantName" in view()).toBe(false);
  });

  it("answers an empty view before session.init", () => {
    const view = createPaymentViewHandler(() => undefined, { log: vi.fn() });
    expect(view()).toEqual({
      paymentKind: "payment",
      hasMandate: false,
      isGuest: false,
      methods: [],
      saved: [],
    });
  });
});

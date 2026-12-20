// Lists and states for the payment frame's tests.
import type { PaymentView, ViewMethod, ViewSaved } from "./selection-view.js";
import { type Available, INITIAL_STATE, type MethodRef, type State } from "./reducer.js";

export const CARD: ViewMethod = {
  type: "card",
  category: "card",
  saveSupport: "yes",
  kind: "card",
  experience: ["sdk"],
};
export const IDEAL: ViewMethod = {
  type: "ideal",
  category: "bank_redirect",
  banks: ["ing", "rabobank"],
  saveSupport: "no",
  kind: "redirect",
  experience: ["redirect"],
};
export const KLARNA: ViewMethod = {
  type: "klarna",
  category: "pay_later",
  saveSupport: "no",
  kind: "redirect",
  experience: ["redirect"],
};
export const PAYPAL: ViewMethod = {
  type: "paypal",
  category: "wallet",
  saveSupport: "no",
  kind: "redirect",
  experience: ["redirect"],
};

export const ref = ({ category, type }: ViewMethod): MethodRef => ({ category, type });

export const saved = (id: string, more: Partial<ViewSaved> = {}): ViewSaved => ({
  id,
  type: "card",
  card: { brand: "visa", last4: "4242", expiryMonth: 4, expiryYear: 2099, isExpired: false },
  isDefault: false,
  requiresCvc: false,
  ...more,
});

export const SAVED_DEFAULT = saved("pm_default", { isDefault: true, requiresCvc: true });
export const SAVED_OTHER = saved("pm_other", { lastUsedAt: "2026-06-01T00:00:00Z" });
export const SAVED_NEWER = saved("pm_newer", { lastUsedAt: "2026-12-01T00:00:00Z" });
export const SAVED_EXPIRED = saved("pm_expired", {
  card: { brand: "visa", last4: "1111", expiryMonth: 1, expiryYear: 2020, isExpired: true },
});

export function view(more: Partial<PaymentView> = {}): PaymentView {
  return {
    merchantName: "Acme",
    paymentKind: "payment",
    hasMandate: false,
    isGuest: false,
    methods: [CARD, IDEAL, KLARNA],
    saved: [],
    ...more,
  };
}

export const available = (
  methods: readonly ViewMethod[],
  savedIds: readonly string[] = [],
): Available => ({
  methods: methods.map(ref),
  saved: savedIds,
});

/** A state that holds the given lists and no choice, tick, input or freeze. */
export const stateWith = (lists: Available, more: Partial<State> = {}): State => ({
  ...INITIAL_STATE,
  available: lists,
  ...more,
});

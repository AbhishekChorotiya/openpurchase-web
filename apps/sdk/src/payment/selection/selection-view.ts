// What the payment frame shows and reports, derived from the lists, the options and the selection state. Nothing here is
// stored: the effective selection, the consent shown and the public change are recomputed from their inputs (doc 06).
import { type Consent, consentFor, type ConsentMethod } from "@openpurchase/core/domain";
import type * as z from "zod/mini";

import type {
  paymentToController,
  SelectionKey,
} from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { paymentToHost, StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import type { paymentOptionsSchema } from "../../shared/protocol/messages/host/payment-options.js";
import {
  type Available,
  selectionKeyOf,
  type MethodRef,
  panelKey,
  sameKey,
  type State,
} from "./reducer.js";

export type PaymentView = z.output<
  (typeof paymentToController)["requests"]["payment.view"]["response"]
>;
export type ViewMethod = PaymentView["methods"][number];
export type ViewSaved = PaymentView["saved"][number];
export type PaymentOptions = z.output<typeof paymentOptionsSchema>;
export type PaymentChange = z.output<(typeof paymentToHost)["events"]["payment.changed"]>;

export type Effective =
  | { readonly kind: "saved"; readonly saved: ViewSaved }
  | { readonly kind: "method"; readonly method: ViewMethod }
  | { readonly kind: "none" };

/**
 * The options the lists are derived from: the PayPal redirect row gives way to this element's own wallet strip while it is
 * loading with PayPal expected, or shows PayPal, and shows when the strip answered without it or there is no strip.
 */
export function withStrip(options: PaymentOptions, strip: StripHint | undefined): PaymentOptions {
  const isPaypalInStrip =
    strip !== undefined &&
    strip.state !== "none" &&
    strip.wallets.some((wallet) => wallet === "paypal");
  return isPaypalInStrip
    ? { ...options, exclude: [...(options.exclude ?? []), "paypal"] }
    : options;
}

const isNewCard = (method: ViewMethod): boolean => method.kind === "card";

/**
 * The methods the merchant allows, in the merchant's `order` (unlisted types follow in list order), else the card
 * first and the rest in list order. `include` and `exclude` name types.
 */
export function orderedMethods(view: PaymentView, options: PaymentOptions): readonly ViewMethod[] {
  const { include, exclude, order } = options;
  const allowed = view.methods.filter(
    (method) =>
      (include === undefined || include.includes(method.type)) &&
      !(exclude?.includes(method.type) ?? false),
  );
  const rank = (method: ViewMethod): number => {
    if (order !== undefined) {
      const at = order.indexOf(method.type);
      return at < 0 ? order.length : at;
    }
    return isNewCard(method) ? 0 : 1;
  };
  // Array.prototype.sort is stable, so equal ranks keep the list's order.
  return [...allowed].sort((a, b) => rank(a) - rank(b));
}

const usedAt = (saved: ViewSaved): number => {
  const time = saved.lastUsedAt === undefined ? Number.NaN : Date.parse(saved.lastUsedAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/** The saved cards to show: the default first, then the most recently used; none when the merchant hides them. */
export function orderedSaved(view: PaymentView, options: PaymentOptions): readonly ViewSaved[] {
  if (options.savedPaymentMethods === "hide") return [];
  const rank = (saved: ViewSaved): number => (saved.isDefault ? 0 : 1);
  return [...view.saved].sort((a, b) => rank(a) - rank(b) || usedAt(b) - usedAt(a));
}

/** An expired card is shown, disabled, and can be neither chosen nor the default. */
export const isUsable = (saved: ViewSaved): boolean =>
  saved.card !== undefined && !saved.card.isExpired;

export function availableFor(view: PaymentView, options: PaymentOptions): Available {
  return {
    methods: orderedMethods(view, options),
    saved: orderedSaved(view, options)
      .filter(isUsable)
      .map(({ id }) => id),
  };
}

/** The selection the customer sees: their pick while it is valid, else the default saved card, else the first method. */
export function effectiveSelection(
  state: State,
  view: PaymentView,
  options: PaymentOptions,
): Effective {
  const { intent } = state;
  if (intent.tag === "none") return { kind: "none" };
  const methods = orderedMethods(view, options);
  const saved = orderedSaved(view, options).filter(isUsable);
  if (intent.tag === "saved") {
    const picked = saved.find(({ id }) => id === intent.id);
    if (picked) return { kind: "saved", saved: picked };
  }
  if (intent.tag === "method") {
    const { method: wanted } = intent;
    const picked = methods.find((own) => panelKey(own) === panelKey(wanted));
    if (picked) return { kind: "method", method: picked };
  }
  const [defaultSaved] = saved;
  if (defaultSaved) return { kind: "saved", saved: defaultSaved };
  const [first] = methods;
  return first ? { kind: "method", method: first } : { kind: "none" };
}

export function effectiveKey(effective: Effective): SelectionKey | undefined {
  if (effective.kind === "saved") return { kind: "saved", id: effective.saved.id };
  return effective.kind === "method" ? selectionKeyOf(effective.method) : undefined;
}

/** "Use a different payment method": the last method the customer chose, else the first one. */
export function differentMethod(
  state: State,
  view: PaymentView,
  options: PaymentOptions,
): MethodRef | undefined {
  const [first] = orderedMethods(view, options);
  return state.lastMethod ?? (first && { category: first.category, type: first.type });
}

/** Closing the open method applies to the accordion and the list; tabs always have one selected. */
export const isCollapsible = (layout: PaymentOptions["layout"]): boolean => layout !== "tabs";

export interface ConsentView {
  readonly consent: Consent;
  /** The mandate text is shown, unless the merchant displays the terms itself. */
  readonly isTermsShown: boolean;
}

function consentMethodOf(effective: Exclude<Effective, { kind: "none" }>): ConsentMethod {
  if (effective.kind === "saved") return "savedCard";
  return isNewCard(effective.method) ? "newCard" : "method";
}

/** One decision for what to show and what core sends: `consentFor`, narrowed by the merchant's options. */
export function consentView(
  effective: Effective,
  view: PaymentView,
  options: PaymentOptions,
): ConsentView {
  if (effective.kind === "none") return { consent: { kind: "none" }, isTermsShown: false };
  const decided = consentFor({
    hasMandate: view.hasMandate,
    isGuest: view.isGuest,
    saveSupport: effective.kind === "method" ? effective.method.saveSupport : "no",
    method: consentMethodOf(effective),
  });
  // `hidden` removes the checkbox and never overrides a mandate.
  const consent: Consent =
    decided.kind === "save" && options.saveConsent === "hidden" ? { kind: "none" } : decided;
  return {
    consent,
    isTermsShown: consent.kind === "mandate" && options.terms !== "merchant-displayed",
  };
}

/** The tick counts only for the selection it was ticked for, and only while a checkbox is shown. */
export function isSaveRequested(state: State, effective: Effective, shown: ConsentView): boolean {
  return shown.consent.kind === "save" && sameKey(state.tick, effectiveKey(effective));
}

type ShownError = NonNullable<PaymentChange["error"]>;

/**
 * The public change: it never holds a value, a brand or the last four digits (doc 09). `complete` is false until the
 * selected method's projection has settled, which is when its form reports.
 */
export function changeEvent({
  state,
  effective,
  view,
  options,
  error,
}: {
  readonly state: State;
  readonly effective: Effective;
  readonly view: PaymentView;
  readonly options: PaymentOptions;
  readonly error: ShownError | undefined;
}): PaymentChange {
  const shown = consentView(effective, view, options);
  const base = { saveRequested: isSaveRequested(state, effective, shown) };
  const withError = (change: Omit<PaymentChange, "error">): PaymentChange =>
    error === undefined ? change : { ...change, error };
  if (effective.kind === "none") {
    return withError({ complete: false, empty: true, selected: null, ...base });
  }
  if (effective.kind === "saved") {
    const { saved } = effective;
    const cvc = state.cvc?.id === saved.id ? state.cvc : undefined;
    return withError({
      complete: !saved.requiresCvc || cvc?.complete === true,
      empty: cvc?.empty ?? true,
      selected: { type: saved.type, savedPaymentMethodId: saved.id },
      ...base,
    });
  }
  const panel = state.panels[panelKey(effective.method)];
  const isCard = isNewCard(effective.method);
  return withError({
    complete: panel?.complete === true && (!isCard || state.card.complete),
    empty: (panel?.empty ?? true) && (!isCard || state.card.empty),
    selected: { type: effective.method.type },
    ...base,
  });
}

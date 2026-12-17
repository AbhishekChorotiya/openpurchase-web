// The payment frame's own strings (en.payment.json): plain text with `{name}` placeholders, so no message parser is
// needed. Like the address catalog, `localeOverrides` do not apply; the controller words refusals with the session's
// locale. English is bundled with the frame, Arabic is a separate chunk.
import en from "@openpurchase/assets/locales/en.payment.json";
import { useSyncExternalStore } from "react";

import type { CatalogLocale } from "../shared/i18n/resolve.js";
import { BRAND_NAMES } from "../shared/card-inputs/brand-names.js";
import type { ViewSaved } from "./selection/selection-view.js";

export type PaymentMessageKey = keyof typeof en;
type PaymentCatalog = Readonly<Record<PaymentMessageKey, string>>;

async function loadPaymentCatalog(locale: CatalogLocale): Promise<PaymentCatalog> {
  switch (locale) {
    case "ar":
      return (await import("@openpurchase/assets/locales/ar.payment.json")).default;
    case "en":
      return en;
  }
}

let current: PaymentCatalog = en;
const listeners = new Set<() => void>();

/** Loads the catalog of `locale` and re-renders the readers. */
export async function setPaymentLocale(locale: CatalogLocale): Promise<void> {
  current = await loadPaymentCatalog(locale);
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The text of `key`, with each `{name}` replaced by its value (a name without a value stays empty). */
function formatPayment(
  catalog: PaymentCatalog,
  key: PaymentMessageKey,
  values: Readonly<Record<string, string>> = {},
): string {
  return catalog[key].replaceAll(/\{(\w+)\}/g, (match: string, name: string) => values[name] ?? "");
}

export type PaymentMessage = (
  key: PaymentMessageKey,
  values?: Readonly<Record<string, string>>,
) => string;

/** For code outside React (announcements): reads the catalog as it is now. */
export const paymentMessage: PaymentMessage = (key, values) => formatPayment(current, key, values);

/** A lookup into the current catalog; the caller re-renders when the locale changes. */
export function usePaymentMessage(): PaymentMessage {
  const catalog = useSyncExternalStore(subscribe, () => current);
  return (key, values) => formatPayment(catalog, key, values);
}

// The method names the catalog has; a type outside the table is shown as its own name.
const METHOD_KEYS: Readonly<Record<string, PaymentMessageKey>> = {
  card: "payment.method.card",
  ideal: "payment.method.ideal",
  eps: "payment.method.eps",
  przelewy24: "payment.method.przelewy24",
  klarna: "payment.method.klarna",
  afterpay_clearpay: "payment.method.afterpay_clearpay",
  paypal: "payment.method.paypal",
  ali_pay: "payment.method.ali_pay",
  knet: "payment.method.knet",
  benefit: "payment.method.benefit",
};

/** The display name of a payment method type. */
export function methodLabel(message: PaymentMessage, type: string): string {
  const key = Object.hasOwn(METHOD_KEYS, type) ? METHOD_KEYS[type] : undefined;
  return key === undefined ? type : message(key);
}

/** "Visa ending 4242, expires 04/2027" for a saved card. */
export function savedLabel(message: PaymentMessage, saved: ViewSaved): string {
  const { card } = saved;
  if (card === undefined) return saved.type;
  return message("payment.saved.row", {
    brand: card.brand === undefined ? "" : BRAND_NAMES[card.brand],
    last4: card.last4,
    expiry: `${String(card.expiryMonth).padStart(2, "0")}/${card.expiryYear}`,
  });
}

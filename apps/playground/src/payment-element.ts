// The payment element: the SDK shows the methods, saved cards and each method's fields; the page sees only its change events.
import type { PaymentElement, PaymentElementOptions, PaymentSession } from "@openpurchase/js";

import { readElementsOptions } from "./appearance.js";
import { elements, showIn } from "./dom.js";
import { clearTargets, registerTarget } from "./element-methods.js";

let element: PaymentElement | undefined;

export const isPaymentMode = (): boolean => elements.modeSelect?.value === "payment";

// The options from the playground's JSON input; an empty or invalid input gives the defaults.
const readOptions = (): PaymentElementOptions => {
  const text = elements.paymentOptions?.value.trim();
  if (text === undefined || text === "") return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
};

// The change event carries completeness, the selected type and an error code, never a value.
export const mountPaymentElement = (session: PaymentSession): void => {
  element = session.elements(readElementsOptions()).create("payment", readOptions());
  element.on("change", (event) => {
    showIn(elements.paymentEvents, event);
  });
  element.mount("#payment");
  registerTarget("payment", element);
};

// What the page names at confirm in payment mode: nothing (the element's own selection) or the card panel by type.
export const paymentConfirmParams = () =>
  isPaymentMode() && elements.paymentConfirm?.value === "card"
    ? { paymentMethod: { type: "card", save: false } }
    : undefined;

export const collapsePaymentElement = (): void => {
  element?.collapse();
};

export const destroyPaymentElement = (): void => {
  element?.destroy();
  element = undefined;
  showIn(elements.paymentEvents, "");
  clearTargets();
};

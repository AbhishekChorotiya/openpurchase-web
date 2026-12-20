// The payment element: the SDK shows the methods, saved cards and each method's fields; the page sees only its change events.
import type {
  WalletApproveEvent,
  PaymentElement,
  PaymentElementOptions,
  PaymentSession,
} from "@openpurchase/js";

import { readElementsOptions } from "./appearance.js";
import { elements, showIn } from "./dom.js";
import { clearTargets, registerTarget } from "./element-methods.js";

let element: PaymentElement | undefined;
let approval: WalletApproveEvent | undefined;
const walletLines: string[] = [];

// One line per wallet event of the payment element's strip, newest last; the JSON is pretty-printed like the express page's.
const logWallet = (name: string, payload: unknown): void => {
  walletLines.push(`${name} ${JSON.stringify(payload, null, 2)}`);
  if (elements.paymentWalletEvents) {
    elements.paymentWalletEvents.textContent = walletLines.join("\n");
  }
};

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
  element.on("walletsready", (event) => {
    logWallet("walletsready", event);
  });
  element.on("walletclick", (event) => {
    logWallet("walletclick", event);
  });
  element.on("walletcancel", (event) => {
    logWallet("walletcancel", event);
  });
  element.on("walletapprove", (event) => {
    approval = event;
    logWallet("walletapprove", event);
  });
  element.mount("#payment");
  registerTarget("payment", element);
};

// What the page names at confirm in payment mode: nothing (the element's own selection) or the card panel by type.
export const paymentConfirmParams = () =>
  isPaymentMode() && elements.paymentConfirm?.value === "card"
    ? { paymentMethod: { type: "card", save: false } }
    : undefined;

elements.paymentWalletConfirm?.addEventListener("click", () => {
  void approval?.confirm().then((result) => {
    if (elements.paymentWalletConfirmResult) {
      elements.paymentWalletConfirmResult.textContent = JSON.stringify(result, null, 2);
    }
  });
});

export const collapsePaymentElement = (): void => {
  element?.collapse();
};

export const destroyPaymentElement = (): void => {
  element?.destroy();
  element = undefined;
  approval = undefined;
  walletLines.length = 0;
  if (elements.paymentWalletEvents) elements.paymentWalletEvents.textContent = "";
  if (elements.paymentWalletConfirmResult) elements.paymentWalletConfirmResult.textContent = "";
  showIn(elements.paymentEvents, "");
  clearTargets();
};

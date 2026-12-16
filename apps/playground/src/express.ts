// The express checkout element, when the page asks for it: wallet buttons the SDK mounts in this page. The page sees the events
// (the wallet and booleans, never a wallet value); a manual approval is confirmed with the button below.
import type {
  ExpressCheckoutApproveEvent,
  ExpressCheckoutElement,
  ExpressCheckoutElementOptions,
  PaymentSession,
} from "@openpurchase/js";

import { elements } from "./dom.js";

let element: ExpressCheckoutElement | undefined;
let approval: ExpressCheckoutApproveEvent | undefined;
const lines: string[] = [];

// One line per event, newest last; the JSON is pretty-printed so a test reads a key as it is written.
const log = (name: string, payload: unknown): void => {
  lines.push(`${name} ${JSON.stringify(payload, null, 2)}`);
  if (elements.expressEvents) elements.expressEvents.textContent = lines.join("\n");
};

// The options from the playground's JSON input; an empty or invalid input gives the defaults.
const readOptions = (): ExpressCheckoutElementOptions => {
  const text = elements.expressOptions?.value.trim();
  if (text === undefined || text === "") return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
};

export const mountExpress = (session: PaymentSession): void => {
  if (elements.expressToggle?.checked !== true) return;
  element = session.elements().create("expressCheckout", readOptions());
  element.on("ready", (event) => {
    log("ready", event);
  });
  element.on("click", (event) => {
    log("click", event);
  });
  element.on("cancel", (event) => {
    log("cancel", event);
  });
  element.on("approve", (event) => {
    approval = event;
    log("approve", event);
  });
  element.mount("#express");
  if (elements.expressSection) elements.expressSection.hidden = false;
};

elements.expressConfirm?.addEventListener("click", () => {
  void approval?.confirm().then((result) => {
    if (elements.expressConfirmResult) {
      elements.expressConfirmResult.textContent = JSON.stringify(result, null, 2);
    }
  });
});

export const destroyExpress = (): void => {
  element?.destroy();
  element = undefined;
  approval = undefined;
  lines.length = 0;
  if (elements.expressEvents) elements.expressEvents.textContent = "";
  if (elements.expressConfirmResult) elements.expressConfirmResult.textContent = "";
  if (elements.expressSection) elements.expressSection.hidden = true;
};

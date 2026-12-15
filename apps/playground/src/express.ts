// The express checkout element, when the page asks for it: wallet buttons the SDK mounts in this page; the page sees only `ready`.
import type { ExpressCheckoutElement, PaymentSession } from "@openpurchase/js";

import { elements, showIn } from "./dom.js";

let element: ExpressCheckoutElement | undefined;

export const mountExpress = (session: PaymentSession): void => {
  if (elements.expressToggle?.checked !== true) return;
  element = session.elements().create("expressCheckout");
  element.on("ready", (event) => {
    showIn(elements.expressEvents, event);
  });
  element.mount("#express");
  if (elements.expressSection) elements.expressSection.hidden = false;
};

export const destroyExpress = (): void => {
  element?.destroy();
  element = undefined;
  showIn(elements.expressEvents, "");
  if (elements.expressSection) elements.expressSection.hidden = true;
};

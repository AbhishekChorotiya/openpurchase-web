// The address element as the billing UI: it collects and sends the address, the page sees only its change events.
import type { AddressElement, PaymentSession } from "@openpurchase/js";

import { readElementsOptions } from "./appearance.js";
import { elements, showIn } from "./dom.js";
import { clearTargets, registerTarget } from "./element-methods.js";

let element: AddressElement | undefined;

export const isAddressUi = (): boolean => elements.billingUi?.value === "address";

const showSections = (isAddress: boolean): void => {
  if (elements.billingSection) elements.billingSection.hidden = isAddress;
  if (elements.addressSection) elements.addressSection.hidden = !isAddress;
};

// The merchant's `defaultValues` from the playground's JSON input: strings only; an empty or invalid input gives none.
const readDefaults = (): Record<string, string> | undefined => {
  const text = elements.addressDefaults?.value.trim();
  if (text === undefined || text === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return undefined;
  }
};

// The change event carries completeness and an error code with the field id, never a value.
export const mountAddress = (session: PaymentSession): void => {
  showSections(true);
  const defaultValues = readDefaults();
  element = session.elements(readElementsOptions()).create("address", {
    mode: "billing",
    ...(defaultValues !== undefined && { defaultValues }),
  });
  element.on("change", (event) => {
    showIn(elements.addressEvents, event);
  });
  element.mount("#address");
  registerTarget("address", element);
};

export const destroyAddress = (): void => {
  element?.destroy();
  element = undefined;
  showSections(false);
  showIn(elements.addressEvents, "");
  clearTargets();
};

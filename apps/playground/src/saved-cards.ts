import type { CardFieldElement, PaymentSession, SavedPaymentMethod } from "@openpurchase/js";

import { selectBillingCard } from "./billing-form.js";
import { readElementsOptions } from "./appearance.js";
import { elements } from "./dom.js";

// The selected saved card and its cvc element.
let cvcElement: CardFieldElement | undefined;
let selectedSavedId: string | undefined;

export const destroyCvc = (): void => {
  cvcElement?.destroy();
  cvcElement = undefined;
};

export const clearSavedSelection = (): void => {
  selectedSavedId = undefined;
};

// Confirm params for the selected saved card; undefined when none is selected.
export const savedConfirmParams = () =>
  selectedSavedId === undefined
    ? undefined
    : {
        paymentMethod: {
          savedPaymentMethodId: selectedSavedId,
          ...(cvcElement && { cvc: cvcElement }),
        },
      };

const selectSaved = (next: PaymentSession, method: SavedPaymentMethod): void => {
  const { savedCvcMount, paySaved } = elements;
  selectedSavedId = method.id;
  selectBillingCard(method.id);
  destroyCvc();
  if (savedCvcMount) savedCvcMount.hidden = !method.requiresCvc;
  if (method.requiresCvc) {
    const brand = method.card?.brand;
    const element = next
      .elements(readElementsOptions())
      .create("cardCvc", brand === undefined ? {} : { brand });
    element.mount("#saved-cvc-field");
    cvcElement = element;
  }
  if (paySaved) paySaved.disabled = method.card?.isExpired === true;
};

const describeSavedMethod = (method: SavedPaymentMethod): string => {
  const card = method.card;
  return card === undefined
    ? method.type
    : `${card.brand ?? "card"} ending ${card.last4}, ${String(card.expiryMonth).padStart(2, "0")}/${card.expiryYear}` +
        `${card.isExpired ? " (expired)" : ""}${method.isDefault ? " (default)" : ""}`;
};

const savedMethodRow = (
  next: PaymentSession,
  method: SavedPaymentMethod,
  isChecked: boolean,
): HTMLDivElement => {
  const label = document.createElement("label");
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "saved";
  radio.checked = isChecked;
  radio.addEventListener("change", () => {
    selectSaved(next, method);
  });
  label.append(radio, ` ${describeSavedMethod(method)}`);
  const row = document.createElement("div");
  row.append(label);
  return row;
};

export const renderSaved = (next: PaymentSession): void => {
  const { savedList, savedCvcMount, paySaved } = elements;
  if (!savedList) return;
  const methods = next.savedPaymentMethods;
  savedList.replaceChildren();
  destroyCvc();
  if (savedCvcMount) savedCvcMount.hidden = true;
  const keep = methods.find((method) => method.id === selectedSavedId) ?? methods[0];
  if (keep === undefined) {
    selectedSavedId = undefined;
    selectBillingCard(undefined);
    savedList.textContent = "No saved cards.";
    if (paySaved) paySaved.disabled = true;
    return;
  }
  for (const method of methods)
    savedList.append(savedMethodRow(next, method, method.id === keep.id));
  selectSaved(next, keep);
};

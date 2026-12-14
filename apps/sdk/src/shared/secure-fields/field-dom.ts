// DOM lookups shared by the card element and the split field elements.
import type { SecurePart } from "@openpurchase/core/session";

/** The `name` of each input, which is also what browsers use for autofill. */
export const INPUT_NAMES: Record<SecurePart, string> = {
  cardNumber: "cardnumber",
  cardExpiry: "exp-date",
  cardCvc: "cvc",
  cardholderName: "ccname",
};

// The frame holds only the element, so the input is found by name and refs stay out of render.
export function inputOf(field: SecurePart): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`input[name="${INPUT_NAMES[field]}"]`);
}

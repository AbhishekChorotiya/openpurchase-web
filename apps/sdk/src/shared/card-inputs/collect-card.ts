// What the card element hands the controller on collect: the card when all three fields are valid, else the invalid fields.
import {
  type CardDetails,
  validateCardNumber,
  validateCvc,
  validateExpiry,
} from "@openpurchase/core/domain";

import {
  brandOf,
  CARD_FIELDS,
  digitsOf,
  type FieldErrorEntry,
  type FieldValues,
  splitExpiry,
  validateField,
} from "./card-field-rules.js";

export type CollectOutcome =
  { readonly card: CardDetails } | { readonly fieldErrors: FieldErrorEntry[] };

/** Validates every field; returns the card only when all three are valid. */
export function collectCard(values: FieldValues, now: number): CollectOutcome {
  const number = validateCardNumber(digitsOf(values.cardNumber));
  const expiry = validateExpiry(...splitExpiry(digitsOf(values.cardExpiry)), now);
  const cvc = validateCvc(digitsOf(values.cardCvc), brandOf(values));
  if (number.ok && expiry.ok && cvc.ok) {
    return {
      card: {
        number: number.value.digits,
        expiryMonth: expiry.value.month,
        expiryYear: expiry.value.year,
        cvc: cvc.value,
      },
    };
  }
  return { fieldErrors: fieldErrorsOf(values, now) };
}

/** The invalid fields with their codes, in screen order. */
function fieldErrorsOf(values: FieldValues, now: number): FieldErrorEntry[] {
  return CARD_FIELDS.flatMap((field) => {
    const code = validateField(field, values, now);
    return code === undefined ? [] : [{ field, code }];
  });
}

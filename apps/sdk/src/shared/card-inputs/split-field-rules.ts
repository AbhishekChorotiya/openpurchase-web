// Pure rules for the split field elements: one value per element, so validation, change summaries and collect parts are per part.
import { validateCardholderName, validateExpiry } from "@openpurchase/core/domain";
import type { CardBrand } from "@openpurchase/core/public";
import type { CardParts, CardPart } from "@openpurchase/core/ports";

import { message } from "../i18n/intl.js";
import {
  brandOf,
  type CardChange,
  cvcLengthOf,
  DEFAULT_CVC_LENGTH,
  digitsOf,
  EMPTY_VALUES,
  type FieldErrorCode,
  isFieldFull,
  MAX_CVC_LENGTH,
  splitExpiry,
  validateField,
} from "./card-field-rules.js";

/** What an unbranded security code field learns from the controller; a branded one never uses it. */
export interface CvcContext {
  readonly brand?: CardBrand | undefined;
  readonly cvcLength?: 3 | 4 | undefined;
}

/** The exact code length when known; undefined means 3 or 4 digits are both acceptable. */
export type CvcLength = number | undefined;

export function resolveCvcLength(
  merchantBrand: CardBrand | undefined,
  context: CvcContext,
): CvcLength {
  if (merchantBrand !== undefined) return cvcLengthOf(merchantBrand);
  if (context.cvcLength !== undefined) return context.cvcLength;
  return context.brand === undefined ? undefined : cvcLengthOf(context.brand);
}

export function maxCvcLength(length: CvcLength): number {
  return length ?? MAX_CVC_LENGTH;
}

export function validatePart(
  part: CardPart,
  value: string,
  cvcLength: CvcLength,
  now: number,
): FieldErrorCode | undefined {
  switch (part) {
    case "cardNumber":
    case "cardExpiry":
      return validateField(part, { ...EMPTY_VALUES, [part]: value }, now);
    case "cardCvc":
      return validateCvcValue(digitsOf(value), cvcLength);
    case "cardholderName": {
      const result = validateCardholderName(value);
      if (result.ok) return undefined;
      return result.error === "field_required" ? "field_required" : "field_invalid";
    }
  }
}

function validateCvcValue(digits: string, length: CvcLength): FieldErrorCode | undefined {
  if (digits === "") return "cvc_required";
  const minimum = length ?? DEFAULT_CVC_LENGTH;
  if (digits.length < minimum) return "cvc_incomplete";
  return digits.length > maxCvcLength(length) ? "cvc_invalid" : undefined;
}

/** True once the customer has typed every character the field can take, so an error is no longer premature. */
export function isPartFull(part: CardPart, value: string, cvcLength: CvcLength): boolean {
  switch (part) {
    case "cardNumber":
    case "cardExpiry":
      return isFieldFull(part, { ...EMPTY_VALUES, [part]: value });
    case "cardCvc":
      return digitsOf(value).length >= maxCvcLength(cvcLength);
    case "cardholderName":
      return false;
  }
}

export function toPartChange(
  part: CardPart,
  value: string,
  {
    error,
    cvcLength,
    now,
  }: { error: FieldErrorCode | undefined; cvcLength: CvcLength; now: number },
): CardChange {
  const brand = part === "cardNumber" ? brandOf({ ...EMPTY_VALUES, cardNumber: value }) : undefined;
  return {
    complete: validatePart(part, value, cvcLength, now) === undefined,
    empty: value === "",
    ...(brand !== undefined && { brand }),
    ...(error !== undefined && { error: { code: error, message: message(`error.${error}`) } }),
  };
}

/** The part's value for the collect reply, or undefined when it is invalid (the caller reports the code from `validatePart`). */
export function toCardParts(
  part: CardPart,
  value: string,
  cvcLength: CvcLength,
  now: number,
): CardParts | undefined {
  if (validatePart(part, value, cvcLength, now) !== undefined) return undefined;
  switch (part) {
    case "cardNumber":
      return { cardNumber: digitsOf(value) };
    case "cardExpiry": {
      const expiry = validateExpiry(...splitExpiry(digitsOf(value)), now);
      return expiry.ok ? { cardExpiry: expiry.value } : undefined;
    }
    case "cardCvc":
      return { cardCvc: digitsOf(value) };
    case "cardholderName":
      return { cardholderName: value.trim() };
  }
}

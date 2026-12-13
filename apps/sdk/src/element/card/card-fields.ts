// Pure card-field rules for the card element: per-field validation, change summaries and the collect result.
import {
  type CardDetails,
  detectBrand,
  getCardBrandSpec,
  validateCardNumber,
  validateCvc,
  validateExpiry,
} from "@openpurchase/core/domain";
import type { CardBrand, OpErrorCode } from "@openpurchase/core/public";

import { message } from "../../shared/i18n/intl.js";

export type CardField = "cardNumber" | "cardExpiry" | "cardCvc";

/** The field order on screen; also the order errors are reported and focused in. */
export const CARD_FIELDS = ["cardNumber", "cardExpiry", "cardCvc"] as const satisfies CardField[];

/** The codes the core validators can return for a field; any other core code falls back per field. */
const VALIDATOR_ERROR_CODES = [
  "card_number_incomplete",
  "card_number_invalid",
  "card_brand_unsupported",
  "expiry_incomplete",
  "expiry_invalid",
  "expiry_in_past",
  "cvc_incomplete",
  "cvc_invalid",
] as const;

/** The codes a card field can report; each has an `error.<code>` message. */
export type FieldErrorCode = Extract<
  OpErrorCode,
  (typeof VALIDATOR_ERROR_CODES)[number] | "cvc_required" | "field_required" | "field_invalid"
>;

export interface FieldValues {
  readonly cardNumber: string;
  readonly cardExpiry: string;
  readonly cardCvc: string;
}

export type FieldErrors = Partial<Record<CardField, FieldErrorCode>>;

interface FieldErrorEntry {
  field: CardField;
  code: FieldErrorCode;
}

export interface CardChange {
  readonly complete: boolean;
  readonly empty: boolean;
  readonly brand?: CardBrand;
  readonly error?: { readonly code: FieldErrorCode; readonly message: string };
}

export const EMPTY_VALUES: FieldValues = { cardNumber: "", cardExpiry: "", cardCvc: "" };

const FALLBACK_CODE = {
  cardNumber: "card_number_invalid",
  cardExpiry: "expiry_invalid",
  cardCvc: "cvc_invalid",
} as const satisfies Record<CardField, FieldErrorCode>;

const UNKNOWN_BRAND_MAX_PAN_LENGTH = 19;
export const DEFAULT_CVC_LENGTH = 3;
/** The longest security code any brand takes. */
export const MAX_CVC_LENGTH = 4;
const EXPIRY_DIGITS = 4;

/** Epoch milliseconds, read through one function so render-time code stays free of direct impure calls. */
export function readClock(): number {
  return Date.now();
}

export function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

/** Splits the digits of an expiry field into the month and year parts the core validator takes. */
export function splitExpiry(digits: string): [month: string, year: string] {
  return [digits.slice(0, 2), digits.slice(2)];
}

export function brandOf(values: FieldValues): CardBrand | undefined {
  return detectBrand(digitsOf(values.cardNumber))[0]?.brand;
}

export function cvcLengthOf(brand: CardBrand | undefined): number {
  return brand === undefined ? DEFAULT_CVC_LENGTH : getCardBrandSpec(brand).cvcLength;
}

/** True once the customer has typed every digit the field can take, so an error is no longer premature. */
export function isFieldFull(field: CardField, values: FieldValues): boolean {
  const digits = digitsOf(values[field]).length;
  const brand = brandOf(values);
  switch (field) {
    case "cardNumber":
      return digits >= maxPanLength(brand);
    case "cardExpiry":
      return digits >= EXPIRY_DIGITS;
    case "cardCvc":
      return digits >= cvcLengthOf(brand);
  }
}

function maxPanLength(brand: CardBrand | undefined): number {
  return brand === undefined
    ? UNKNOWN_BRAND_MAX_PAN_LENGTH
    : Math.max(...getCardBrandSpec(brand).panLengths);
}

function narrow(field: CardField, code: OpErrorCode): FieldErrorCode {
  return (VALIDATOR_ERROR_CODES as readonly OpErrorCode[]).includes(code)
    ? (code as FieldErrorCode)
    : FALLBACK_CODE[field];
}

/** The field's error code, or undefined when it is valid. `now` is epoch milliseconds. */
export function validateField(
  field: CardField,
  values: FieldValues,
  now: number,
): FieldErrorCode | undefined {
  const result = validateOne(field, values, now);
  return result.ok ? undefined : narrow(field, result.error);
}

function validateOne(field: CardField, values: FieldValues, now: number) {
  const digits = digitsOf(values[field]);
  switch (field) {
    case "cardNumber":
      return validateCardNumber(digits);
    case "cardExpiry":
      return validateExpiry(...splitExpiry(digits), now);
    case "cardCvc":
      return validateCvc(digits, brandOf(values));
  }
}

export function toChange(values: FieldValues, errors: FieldErrors, now: number): CardChange {
  const brand = brandOf(values);
  const shown = CARD_FIELDS.map((field) => errors[field]).find((code) => code !== undefined);
  return {
    complete: CARD_FIELDS.every((field) => validateField(field, values, now) === undefined),
    empty: CARD_FIELDS.every((field) => values[field] === ""),
    ...(brand !== undefined && { brand }),
    ...(shown !== undefined && { error: { code: shown, message: message(`error.${shown}`) } }),
  };
}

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

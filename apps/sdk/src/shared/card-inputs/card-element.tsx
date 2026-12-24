// The combined card element: number, expiry and security code in one field group, with masking and validation.
import { markSensitive, type Sensitive } from "@openpurchase/core/lib";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { announce } from "../a11y/live-region.js";
import { focusFirstInvalid } from "../a11y/focus.js";
import { useLocaleTag, useMessage } from "../i18n/provider.jsx";
import { FieldGroup } from "../ui/field-group.jsx";
import { TextInputField } from "../ui/text-input-field.jsx";
import { CardBrandBadge } from "./card-brand-badge.jsx";
import { maskPart } from "./mask-field.js";
import { handleNumberBackspace, handleNumberPaste } from "./number-key-handlers.js";
import {
  brandOf,
  CARD_FIELDS,
  type CardChange,
  type CardField,
  cvcLengthOf,
  digitsOf,
  EMPTY_VALUES,
  type FieldErrorCode,
  type FieldErrors,
  type FieldValues,
  isFieldFull,
  readClock,
  toChange,
  validateField,
} from "./card-field-rules.js";
import { collectCard, type CollectOutcome } from "./collect-card.js";
import { INPUT_NAMES, inputOf } from "./field-dom.js";

import type { CardDetails } from "@openpurchase/core/domain";

type CardCollectResult =
  { readonly card: Sensitive<CardDetails> } | Exclude<CollectOutcome, { card: unknown }>;

export interface CardElementHandle {
  /** Validates all three fields, focuses the first invalid one and returns the card or the errors. */
  collect(): CardCollectResult;
  /** Focuses the first field. */
  focus(): void;
  /** Empties every field, e.g. after the payment succeeded (doc 09 §4). */
  clear(): void;
}

export interface CardElementProps {
  readonly ref?: Ref<CardElementHandle>;
  /** Called only when the public change differs from the last one; it never carries values. */
  readonly onChange: (change: CardChange) => void;
  readonly disabled?: boolean;
  /** Shows the detected brand next to the number; true by default. */
  readonly showBrandIcon?: boolean;
}

const NEXT_FIELD: Partial<Record<CardField, CardField>> = {
  cardNumber: "cardExpiry",
  cardExpiry: "cardCvc",
};

const EMPTY_CHANGE_KEY = JSON.stringify({ complete: false, empty: true });

// What the parent can ask of the element.
function useCardHandle(
  ref: Ref<CardElementHandle> | undefined,
  {
    values,
    setValues,
    setErrors,
  }: {
    values: FieldValues;
    setValues: (values: FieldValues) => void;
    setErrors: (errors: FieldErrors) => void;
  },
): void {
  const message = useMessage();
  useImperativeHandle(
    ref,
    () => ({
      collect() {
        const outcome = collectCard(values, readClock());
        if ("card" in outcome) {
          setErrors({});
          return { card: markSensitive(outcome.card) };
        }
        flushSync(() => {
          setErrors(Object.fromEntries(outcome.fieldErrors.map((e) => [e.field, e.code])));
        });
        focusFirstInvalid(CARD_FIELDS.map((field) => inputOf(field)));
        announce(message("card.errors.summary"));
        return outcome;
      },
      focus() {
        inputOf("cardNumber")?.focus();
      },
      clear() {
        setValues(EMPTY_VALUES);
        setErrors({});
      },
    }),
    [values, message, setValues, setErrors],
  );
}

export function CardElement({
  ref,
  onChange,
  disabled = false,
  showBrandIcon = true,
}: CardElementProps) {
  const message = useMessage();
  const locale = useLocaleTag();
  // SECURITY: card values live only in this component's state; they are never logged or sent to the host.
  const [values, setValues] = useState<FieldValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [caretRequest, setCaretRequest] = useState<{ field: CardField; caret: number }>();
  // Focus moves after the commit, so the field it leaves blurs with this update's values, not the previous ones.
  const [advanceRequest, setAdvanceRequest] = useState<{ field: CardField }>();
  const lastChangeKey = useRef(EMPTY_CHANGE_KEY);
  const brand = brandOf(values);

  // The caret is restored after React has written the masked value into the input.
  useLayoutEffect(() => {
    const input = caretRequest && inputOf(caretRequest.field);
    if (caretRequest && input && document.activeElement === input) {
      input.setSelectionRange(caretRequest.caret, caretRequest.caret);
    }
  }, [caretRequest]);

  useLayoutEffect(() => {
    if (advanceRequest) inputOf(advanceRequest.field)?.focus();
  }, [advanceRequest]);

  useEffect(() => {
    const change = toChange(values, errors, readClock());
    const key = JSON.stringify(change);
    if (key === lastChangeKey.current) return;
    lastChangeKey.current = key;
    onChange(change);
    // The error text follows the locale, so a locale change re-derives it.
  }, [values, errors, onChange, locale]);

  useCardHandle(ref, { values, setValues, setErrors });

  // Masks `raw` with the caret kept in place, then shows an error only once the field is full (the rest wait for blur or collect).
  function update(field: CardField, raw: string, caret: number, { advance = true } = {}): void {
    const masked = maskPart(field, { raw, caret, brand, cvcMaxLength: cvcLengthOf(brand) });
    let next: FieldValues = { ...values, [field]: masked.value };
    // A new brand can take a shorter security code (Amex 4 → Visa 3), so an old longer one would never validate.
    if (field === "cardNumber") {
      next = { ...next, cardCvc: digitsOf(next.cardCvc).slice(0, cvcLengthOf(brandOf(next))) };
    }
    setCaretRequest({ field, caret: masked.caret });
    setValues(next);
    const now = readClock();
    const code = validateField(field, next, now);
    setErrors((current) => ({
      ...current,
      [field]: isFieldFull(field, next) ? code : undefined,
    }));
    const following = NEXT_FIELD[field];
    if (following && advance && shouldAdvance(field, masked, code, now)) {
      setAdvanceRequest({ field: following });
    }
  }

  // Advance only when typing at the end just made the field valid, never on a paste or a mid-field edit.
  function shouldAdvance(
    field: CardField,
    masked: { value: string; caret: number },
    code: FieldErrorCode | undefined,
    now: number,
  ): boolean {
    const hasJustBecomeValid =
      code === undefined && validateField(field, values, now) !== undefined;
    return hasJustBecomeValid && masked.caret === masked.value.length;
  }

  function handleFieldChange(field: CardField, raw: string): void {
    update(field, raw, inputOf(field)?.selectionStart ?? raw.length);
  }

  function handleBlur(field: CardField): void {
    if (values[field] === "") return;
    setErrors((current) => ({ ...current, [field]: validateField(field, values, readClock()) }));
  }

  function fieldProps(field: CardField) {
    const code = errors[field];
    return {
      value: values[field],
      isInvalid: code !== undefined,
      errorMessage: code === undefined ? undefined : message(`error.${code}`),
      onChange: (raw: string) => {
        handleFieldChange(field, raw);
      },
    };
  }

  return (
    <FieldGroup label={message("card.group.label")}>
      <TextInputField
        {...fieldProps("cardNumber")}
        className="basis-full"
        label={message("card.number.label")}
        name={INPUT_NAMES.cardNumber}
        autoComplete="cc-number"
        inputMode="numeric"
        isDisabled={disabled}
        inputProps={{
          dir: "ltr",
          placeholder: message("card.number.placeholder"),
          onBlur: () => {
            handleBlur("cardNumber");
          },
          onKeyDown: (event) => {
            handleNumberBackspace(event, (raw, caret) => {
              update("cardNumber", raw, caret);
            });
          },
          // A paste never advances focus.
          onPaste: (event) => {
            handleNumberPaste(event, (raw, caret) => {
              update("cardNumber", raw, caret, { advance: false });
            });
          },
        }}
        adornment={showBrandIcon ? <CardBrandBadge brand={brand} /> : undefined}
      />
      <TextInputField
        {...fieldProps("cardExpiry")}
        className="flex-1"
        label={message("card.expiry.label")}
        name={INPUT_NAMES.cardExpiry}
        autoComplete="cc-exp"
        inputMode="numeric"
        isDisabled={disabled}
        inputProps={{
          dir: "ltr",
          placeholder: message("card.expiry.placeholder"),
          onBlur: () => {
            handleBlur("cardExpiry");
          },
        }}
      />
      <TextInputField
        {...fieldProps("cardCvc")}
        className="flex-1"
        label={message("card.cvc.label")}
        name={INPUT_NAMES.cardCvc}
        autoComplete="cc-csc"
        inputMode="numeric"
        isDisabled={disabled}
        inputProps={{
          dir: "ltr",
          placeholder: message("card.cvc.placeholder"),
          maxLength: cvcLengthOf(brand),
          onBlur: () => {
            handleBlur("cardCvc");
          },
        }}
      />
    </FieldGroup>
  );
}

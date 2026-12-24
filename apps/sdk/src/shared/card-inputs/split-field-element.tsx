// A single card field element (card number, expiry, security code or cardholder name) for merchants who lay out their own form.
import { markSensitive, type Sensitive } from "@openpurchase/core/lib";
import type { CardParts, CardPart } from "@openpurchase/core/ports";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { announce } from "../a11y/live-region.js";
import { focusFirstInvalid } from "../a11y/focus.js";
import { useLocaleTag, useMessage } from "../i18n/provider.jsx";
import type { FrameElementOptions } from "../protocol/boot-params.js";
import { TextInputField } from "../ui/text-input-field.jsx";
import { CardBrandBadge } from "./card-brand-badge.jsx";
import {
  brandOf,
  type CardChange,
  readClock,
  EMPTY_VALUES,
  type FieldErrorCode,
} from "./card-field-rules.js";
import { INPUT_NAMES, inputOf } from "./field-dom.js";
import { maskPart } from "./mask-field.js";
import { handleNumberBackspace, handleNumberPaste } from "./number-key-handlers.js";
import {
  type CvcContext,
  isPartFull,
  maxCvcLength,
  resolveCvcLength,
  toPartChange,
  toCardParts,
  validatePart,
} from "./split-field-rules.js";

type SplitCollectResult =
  | { readonly parts: Sensitive<CardParts> }
  | { readonly fieldErrors: { field: CardPart; code: FieldErrorCode }[] };

export interface SplitFieldHandle {
  /** Validates the field, focuses it when invalid and returns its part or the error. */
  collect(): SplitCollectResult;
  /** Focuses the input, e.g. when the host asks or the previous field auto-advanced. */
  focus(): void;
  /** Empties the field, e.g. after the payment succeeded (doc 09 §4). */
  clear(): void;
}

export interface SplitFieldElementProps {
  readonly ref?: Ref<SplitFieldHandle>;
  readonly part: CardPart;
  readonly options: FrameElementOptions;
  /** From the controller; a security code field with a `brand` option ignores it. */
  readonly context?: CvcContext;
  /** Called only when the public change differs from the last one; it never carries values. */
  readonly onChange: (change: CardChange) => void;
  /** Called when typing at the end of the field just completed it. */
  readonly onAdvance: () => void;
}

const EMPTY_CHANGE_KEY = JSON.stringify({ complete: false, empty: true });
const NAME_MAX_LENGTH = 100;

export function SplitFieldElement({
  ref,
  part,
  options,
  context = {},
  onChange,
  onAdvance,
}: SplitFieldElementProps) {
  const message = useMessage();
  const locale = useLocaleTag();
  // SECURITY: the value lives only in this component's state; it is never logged or sent to the host.
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<FieldErrorCode>();
  const [caretRequest, setCaretRequest] = useState<number>();
  const lastChangeKey = useRef(EMPTY_CHANGE_KEY);
  const cvcLength = part === "cardCvc" ? resolveCvcLength(options.brand, context) : undefined;
  // A new brand can take a shorter security code (Amex 4 -> Visa 3), so an old longer one is cut at render.
  const value = part === "cardCvc" ? typed.slice(0, maxCvcLength(cvcLength)) : typed;
  const brand = part === "cardNumber" ? brandOf({ ...EMPTY_VALUES, cardNumber: value }) : undefined;
  // A saved card's security code is branded by the merchant and is the last field; it never moves focus on.
  const canAdvance =
    options.autoAdvance !== false &&
    part !== "cardholderName" &&
    !(part === "cardCvc" && options.brand);

  useLayoutEffect(() => {
    const input = inputOf(part);
    if (caretRequest !== undefined && input && document.activeElement === input) {
      input.setSelectionRange(caretRequest, caretRequest);
    }
  }, [caretRequest, part]);

  useEffect(() => {
    const change = toPartChange(part, value, { error, cvcLength, now: readClock() });
    const key = JSON.stringify(change);
    if (key === lastChangeKey.current) return;
    lastChangeKey.current = key;
    onChange(change);
    // The error text follows the locale, so a locale change re-derives it.
  }, [part, value, error, cvcLength, onChange, locale]);

  useImperativeHandle(
    ref,
    () => ({
      collect() {
        const now = readClock();
        const parts = toCardParts(part, value, cvcLength, now);
        if (parts) {
          setError(undefined);
          return { parts: markSensitive(parts) };
        }
        const code = validatePart(part, value, cvcLength, now) ?? "field_invalid";
        flushSync(() => {
          setError(code);
        });
        focusFirstInvalid([inputOf(part)]);
        announce(message("card.errors.summary"));
        return { fieldErrors: [{ field: part, code }] };
      },
      focus() {
        inputOf(part)?.focus();
      },
      clear() {
        setTyped("");
        setError(undefined);
      },
    }),
    [part, value, cvcLength, message],
  );

  function update(raw: string, caret: number, isAdvanceAllowed = true): void {
    const masked = maskPart(part, { raw, caret, brand, cvcMaxLength: maxCvcLength(cvcLength) });
    const now = readClock();
    const code = validatePart(part, masked.value, cvcLength, now);
    setCaretRequest(masked.caret);
    setTyped(masked.value);
    setError(isPartFull(part, masked.value, cvcLength) ? code : undefined);
    if (canAdvance && isAdvanceAllowed && isAdvanceTrigger(masked, code, now)) onAdvance();
  }

  // Advance only when typing at the end just made the field valid, never on a paste or a mid-field edit.
  function isAdvanceTrigger(
    masked: { value: string; caret: number },
    code: FieldErrorCode | undefined,
    now: number,
  ): boolean {
    const hasLength = part !== "cardCvc" || cvcLength !== undefined;
    const hasJustBecomeValid =
      code === undefined && validatePart(part, value, cvcLength, now) !== undefined;
    const isTypedAtEnd = masked.caret === masked.value.length;
    return hasLength && hasJustBecomeValid && isTypedAtEnd;
  }

  function handleBlur(): void {
    if (value === "") return;
    setError(validatePart(part, value, cvcLength, readClock()));
  }

  const label = LABELS[part];
  return (
    <TextInputField
      value={value}
      isInvalid={error !== undefined}
      errorMessage={error === undefined ? undefined : message(`error.${error}`)}
      isDisabled={options.disabled === true}
      onChange={(raw) => {
        update(raw, inputOf(part)?.selectionStart ?? raw.length);
      }}
      label={message(label.label)}
      name={INPUT_NAMES[part]}
      autoComplete={label.autoComplete}
      inputMode={part === "cardholderName" ? "text" : "numeric"}
      inputProps={{
        dir: part === "cardholderName" ? "auto" : "ltr",
        placeholder: options.placeholder ?? message(label.placeholder),
        onBlur: handleBlur,
        ...(part === "cardCvc" && { maxLength: maxCvcLength(cvcLength) }),
        ...(part === "cardholderName" && { maxLength: NAME_MAX_LENGTH }),
        ...(part === "cardNumber" && {
          onKeyDown: (event) => {
            handleNumberBackspace(event, (raw, caret) => {
              update(raw, caret);
            });
          },
          onPaste: (event) => {
            handleNumberPaste(event, (raw, caret) => {
              update(raw, caret, false);
            });
          },
        }),
      }}
      adornment={
        part === "cardNumber" && options.showBrandIcon !== false ? (
          <CardBrandBadge brand={brand} />
        ) : undefined
      }
    />
  );
}

const LABELS = {
  cardNumber: {
    label: "card.number.label",
    placeholder: "card.number.placeholder",
    autoComplete: "cc-number",
  },
  cardExpiry: {
    label: "card.expiry.label",
    placeholder: "card.expiry.placeholder",
    autoComplete: "cc-exp",
  },
  cardCvc: { label: "card.cvc.label", placeholder: "card.cvc.placeholder", autoComplete: "cc-csc" },
  cardholderName: {
    label: "cardholder.label",
    placeholder: "cardholder.placeholder",
    autoComplete: "cc-name",
  },
} as const;

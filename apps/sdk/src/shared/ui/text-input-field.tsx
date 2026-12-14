// A labelled text input with error text, built on React Aria; the building block of every card field.
import { type ReactNode, type Ref, useMemo } from "react";
import { FieldError, Input, type InputProps, Label, TextField } from "react-aria-components";
import { tv } from "tailwind-variants/lite";

import { guardedInputRef } from "./block-value-attribute.js";

const textInputField = tv({
  slots: {
    root: "flex min-w-0 flex-col gap-stack",
    label: "text-label font-medium text-secondary",
    control: "relative flex items-center",
    input:
      "h-control w-full rounded-control border border-border bg-surface px-control-x py-control-y font-base text-base text-primary placeholder:text-placeholder data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-1 data-[focus-visible]:outline-focus-ring data-[invalid]:border-error data-[disabled]:text-disabled",
    adornment: "pointer-events-none absolute inset-e-control-x flex items-center",
    error: "text-caption text-error",
  },
  variants: {
    hasAdornment: { true: { input: "pe-12" } },
  },
});

export interface TextInputFieldProps {
  /** Visible label; also the input's accessible name. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly errorMessage?: string | undefined;
  readonly isInvalid?: boolean;
  readonly isDisabled?: boolean;
  readonly name?: string;
  /** The field's kind (`email`, `name`...), exposed as `data-kind`; never a value. */
  readonly kind?: string;
  readonly autoComplete?: string;
  readonly inputMode?: "text" | "numeric" | "decimal" | "tel";
  /** Lets a masking element restore the caret after it rewrites the value. */
  readonly inputRef?: Ref<HTMLInputElement>;
  /**
   * Native input attributes and handlers: `placeholder`, `dir="ltr"` (card numbers, expiry dates and
   * codes stay left-to-right in RTL locales), and `onInput` / `onKeyDown` / `onPaste` for caret-aware masking.
   */
  readonly inputProps?: Omit<InputProps, "className" | "style" | "ref">;
  /** Decorative end-of-input content, such as a brand badge. */
  readonly adornment?: ReactNode;
  readonly className?: string;
}

export function TextInputField({
  label,
  value,
  onChange,
  errorMessage,
  inputRef,
  inputProps,
  adornment,
  className,
  kind,
  ...fieldProps
}: TextInputFieldProps) {
  const styles = textInputField({ hasAdornment: adornment !== undefined });
  const setInput = useMemo(() => guardedInputRef(inputRef), [inputRef]);
  return (
    <TextField
      className={styles.root({ class: className })}
      data-part="field"
      value={value}
      onChange={onChange}
      {...fieldProps}
      // `aria` leaves invalid state to our own validation: no browser bubbles, just aria-invalid.
      validationBehavior="aria"
    >
      <Label className={styles.label()} data-part="label">
        {label}
      </Label>
      {/* The adornment sits at the end of the input's own direction, so it never covers the digits of a `dir="ltr"` input on an RTL page. */}
      <div className={styles.control()} dir={inputProps?.dir}>
        <Input
          {...inputProps}
          ref={setInput}
          className={styles.input()}
          data-part="input"
          data-kind={kind}
        />
        {adornment !== undefined && <span className={styles.adornment()}>{adornment}</span>}
      </div>
      {errorMessage !== undefined && (
        <FieldError className={styles.error()} data-part="error-text">
          {errorMessage}
        </FieldError>
      )}
    </TextField>
  );
}

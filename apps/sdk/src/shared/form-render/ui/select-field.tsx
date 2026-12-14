// A labelled native select: the OS list is localized, touch friendly and costs no bytes. Styled like the text input.
import { type Ref, useId } from "react";
import { tv } from "tailwind-variants/lite";

import type { FieldOption } from "../types.js";

const selectField = tv({
  slots: {
    root: "flex min-w-0 flex-col gap-stack",
    label: "text-label font-medium text-secondary",
    select:
      "h-control w-full rounded-control border border-border bg-surface px-control-x py-control-y font-base text-base text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring aria-[invalid=true]:border-error disabled:text-disabled",
    error: "text-caption text-error",
  },
});

export interface SelectFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur: () => void;
  readonly options: readonly FieldOption[];
  /** The blank first choice, such as "Select". */
  readonly placeholder: string;
  readonly errorMessage?: string | undefined;
  readonly isDisabled?: boolean;
  readonly name?: string;
  /** The field's kind (`country`, `state`, `bank`...), exposed as `data-kind`; never a value. */
  readonly kind?: string;
  readonly autoComplete?: string;
  readonly dir?: "ltr";
  /** Option labels are English text (a subdivision list), whatever the frame's language. */
  readonly isEnglish?: boolean;
  readonly selectRef?: Ref<HTMLSelectElement>;
}

export function SelectField({
  label,
  value,
  onChange,
  onBlur,
  options,
  placeholder,
  errorMessage,
  isDisabled,
  isEnglish,
  kind,
  selectRef,
  ...attributes
}: SelectFieldProps) {
  const styles = selectField();
  const id = useId();
  const errorId = `${id}-error`;
  const isInvalid = errorMessage !== undefined;
  return (
    <div className={styles.root()} data-part="field">
      <label htmlFor={id} className={styles.label()} data-part="label">
        {label}
      </label>
      <select
        {...attributes}
        id={id}
        ref={selectRef}
        className={styles.select()}
        data-part="select"
        data-kind={kind}
        value={value}
        disabled={isDisabled}
        aria-invalid={isInvalid}
        aria-describedby={isInvalid ? errorId : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onBlur={onBlur}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value} lang={isEnglish ? "en" : undefined}>
            {option.label ?? option.value}
          </option>
        ))}
      </select>
      {isInvalid && (
        <p id={errorId} className={styles.error()} data-part="error-text">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

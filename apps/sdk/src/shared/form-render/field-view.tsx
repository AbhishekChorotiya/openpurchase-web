// One field of the address form: a text input or a select, bound to React Hook Form.
import { type Control, useController } from "react-hook-form";

import { useAddressMessage } from "./address-messages.jsx";
import { TextInputField } from "../ui/text-input-field.jsx";
import { SelectField } from "../ui/select-field.jsx";
import { readValue, type Values } from "./resolver.js";
import type { RenderField } from "./types.js";
import { fieldKey } from "./values.js";

// Email, phone numbers, codes and dates stay left-to-right in right-to-left languages.
const LTR_KINDS: ReadonlySet<RenderField["kind"]> = new Set([
  "email",
  "phone",
  "phone_country_code",
  "date_of_birth",
]);
const INPUT_MODES: Readonly<Partial<Record<RenderField["kind"], "email" | "tel">>> = {
  email: "email",
  phone: "tel",
};

export interface FieldViewProps {
  readonly field: RenderField;
  readonly control: Control<Values>;
  readonly isDisabled: boolean;
  /** Called when the customer changes the value, so a later projection never overwrites it. */
  readonly onEdit: (key: string) => void;
}

export function FieldView({ field, control, isDisabled, onEdit }: FieldViewProps) {
  const message = useAddressMessage();
  const key = fieldKey(field.id);
  const { field: bound, fieldState } = useController({ name: key, control });
  const errorMessage = fieldState.error?.message;
  const dir = LTR_KINDS.has(field.kind) ? ("ltr" as const) : undefined;
  const value = readValue({ [key]: bound.value }, key);
  const onChange = (next: string): void => {
    onEdit(key);
    bound.onChange(next);
  };
  const shared = {
    label: field.label,
    value,
    onChange,
    errorMessage,
    isDisabled,
    name: field.id,
    kind: field.kind,
    ...(field.autocomplete !== undefined && { autoComplete: field.autocomplete }),
  };
  if (field.options !== undefined && field.options.length > 0) {
    return (
      <SelectField
        {...shared}
        onBlur={bound.onBlur}
        options={field.options}
        placeholder={message("address.select.placeholder")}
        selectRef={bound.ref}
        {...(dir !== undefined && { dir })}
        {...(field.isEnglish && { isEnglish: true })}
      />
    );
  }
  const inputMode = INPUT_MODES[field.kind];
  return (
    <TextInputField
      {...shared}
      isInvalid={errorMessage !== undefined}
      inputRef={bound.ref}
      inputProps={{
        onBlur: bound.onBlur,
        ...(dir !== undefined && { dir }),
        ...(inputMode !== undefined && { inputMode }),
        ...(field.placeholder !== undefined && { placeholder: field.placeholder }),
        ...(field.maxLength !== undefined && { maxLength: field.maxLength }),
      }}
    />
  );
}

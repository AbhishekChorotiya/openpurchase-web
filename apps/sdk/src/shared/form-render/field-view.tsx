// One field of a form: a text input or a native select bound to the shared form model. A bank list and any other option
// list is a select. The field re-renders only when its own value or error changes.
import { useCallback, useRef, useSyncExternalStore } from "react";

import { SelectField } from "../ui/select-field.jsx";
import { TextInputField } from "../ui/text-input-field.jsx";
import { useAddressMessage } from "./address-messages.jsx";
import type { FormModel } from "./form-model.js";
import type { RenderField, ValidationMessages } from "./types.js";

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

/**
 * Keeps the focus on a field whose control changes kind, as the state's text input and select do when a country's list
 * arrives. React detaches the old control while it is still in the document and attaches the new one in the same commit.
 */
function useKeptFocus(): (control: HTMLElement | null) => void {
  const attached = useRef<HTMLElement>(null);
  const wasFocused = useRef(false);
  return useCallback((control: HTMLElement | null) => {
    if (control === null) {
      // Focus that moved to another frame or to the host page leaves no focused element here, so it is never taken back.
      wasFocused.current = attached.current === document.activeElement;
    } else if (wasFocused.current) {
      control.focus({ preventScroll: true });
    }
    attached.current = control;
  }, []);
}

export interface FieldViewProps {
  readonly field: RenderField;
  readonly model: FormModel;
  readonly messages: ValidationMessages;
  readonly isDisabled: boolean;
  /** A bank list shows the bank's name for its code, and its own blank first choice. */
  readonly bank?: {
    readonly label: (code: string) => string;
    readonly placeholder: string;
  };
}

export function FieldView({ field, model, messages, isDisabled, bank }: FieldViewProps) {
  const addressMessage = useAddressMessage();
  const { id } = field;
  const subscribe = useCallback(
    (listener: () => void) => model.subscribeField(id, listener),
    [model, id],
  );
  useSyncExternalStore(subscribe, () => model.fieldVersion(id));
  const keptFocus = useKeptFocus();
  const code = model.errorOf(id);
  const errorMessage = code === undefined ? undefined : messages[code];
  const direction = LTR_KINDS.has(field.kind) ? ("ltr" as const) : undefined;
  const shared = {
    label: field.label,
    value: model.valueOf(id),
    onChange: (next: string): void => {
      model.edit(field, next);
    },
    errorMessage,
    isDisabled,
    name: id,
    kind: field.kind,
    ...(field.autocomplete !== undefined && { autoComplete: field.autocomplete }),
  };
  const handleBlur = (): void => {
    model.blur(field);
  };
  const isBank = bank !== undefined && field.kind === "bank";
  if (isBank || (field.options?.length ?? 0) > 0) {
    const options = field.options ?? [];
    return (
      <SelectField
        {...shared}
        selectRef={keptFocus}
        onBlur={handleBlur}
        options={
          isBank
            ? options.map((option) => ({
                ...option,
                label: option.label ?? bank.label(option.value),
              }))
            : options
        }
        placeholder={isBank ? bank.placeholder : addressMessage("address.select.placeholder")}
        {...(direction !== undefined && { dir: direction })}
        {...(field.isEnglish && { isEnglish: true })}
      />
    );
  }
  const inputMode = INPUT_MODES[field.kind];
  return (
    <TextInputField
      {...shared}
      inputRef={keptFocus}
      isInvalid={code !== undefined}
      inputProps={{
        onBlur: handleBlur,
        ...(direction !== undefined && { dir: direction }),
        ...(inputMode !== undefined && { inputMode }),
        ...(field.placeholder !== undefined && { placeholder: field.placeholder }),
        ...(field.maxLength !== undefined && { maxLength: field.maxLength }),
      }}
    />
  );
}

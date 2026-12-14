// One field of a method's form, bound to the frame's id-keyed value store (there is no form library here: the store is
// the only draft, and an id two methods share is one entry). A bank list and any other option list is a native select.
import { useSyncExternalStore } from "react";

import { useAddressMessage } from "../../shared/form-render/address-messages.jsx";
import type { Projection, RenderField } from "../../shared/form-render/types.js";
import { SelectField } from "../../shared/form-render/ui/select-field.jsx";
import { TextInputField } from "../../shared/ui/text-input-field.jsx";
import { usePaymentMessage } from "../messages.js";
import type { PaymentModel } from "../store/payment-model.js";
import { bankLabel, useBankLabels } from "./bank-labels.js";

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

export interface StoreFieldProps {
  readonly field: RenderField;
  readonly messages: Projection["messages"];
  readonly model: PaymentModel;
  readonly isDisabled: boolean;
}

export function StoreField({ field, messages, model, isDisabled }: StoreFieldProps) {
  const { values } = model;
  useSyncExternalStore(values.subscribe, values.version);
  const paymentMessage = usePaymentMessage();
  const addressMessage = useAddressMessage();
  const banks = useBankLabels();
  const code = values.errorOf(field.id);
  const dir = LTR_KINDS.has(field.kind) ? ("ltr" as const) : undefined;
  const shared = {
    label: field.label,
    value: values.valueOf(field.id),
    onChange: (next: string): void => {
      values.edit(field.id, next);
    },
    errorMessage: code === undefined ? undefined : messages[code],
    isDisabled,
    name: field.id,
    kind: field.kind,
    ...(field.autocomplete !== undefined && { autoComplete: field.autocomplete }),
  };
  const isBank = field.kind === "bank";
  if (isBank || (field.options?.length ?? 0) > 0) {
    const options = field.options ?? [];
    return (
      <SelectField
        {...shared}
        onBlur={noop}
        options={
          isBank
            ? options.map((option) => ({
                ...option,
                label: option.label ?? bankLabel(banks, option.value),
              }))
            : options
        }
        placeholder={
          isBank
            ? paymentMessage("payment.bank.placeholder")
            : addressMessage("address.select.placeholder")
        }
        {...(dir !== undefined && { dir })}
        {...(field.isEnglish && { isEnglish: true })}
      />
    );
  }
  const inputMode = INPUT_MODES[field.kind];
  return (
    <TextInputField
      {...shared}
      isInvalid={code !== undefined}
      inputProps={{
        ...(dir !== undefined && { dir }),
        ...(inputMode !== undefined && { inputMode }),
        ...(field.placeholder !== undefined && { placeholder: field.placeholder }),
        ...(field.maxLength !== undefined && { maxLength: field.maxLength }),
      }}
    />
  );
}

function noop(): void {
  // Errors show when the selection is collected and clear when the customer edits; a blur changes nothing.
}

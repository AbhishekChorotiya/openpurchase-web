"use client";

// Billing fields rendered from `session.getFormSchema()`, until the address element (step 3b).
import type { FormSchema, FormValues, PaymentSession } from "@openpurchase/js";
import { useEffect, useState } from "react";

interface BillingFieldsProps {
  readonly session: PaymentSession;
  readonly values: FormValues;
  readonly onChange: (values: FormValues) => void;
  /** Compile the schema for a saved card: the fields the merchant may collect. */
  readonly savedPaymentMethodId?: string;
}

export function BillingFields({
  session,
  values,
  onChange,
  savedPaymentMethodId,
}: BillingFieldsProps) {
  const [schema, setSchema] = useState<FormSchema>();
  // Fields that depend on the country (state, postal code) are compiled again when it changes.
  const country =
    schema?.dependsOnCountry === undefined ? undefined : values[schema.dependsOnCountry];

  useEffect(() => {
    let isCurrent = true;
    const options = {
      ...(country !== undefined && country !== "" && { billingCountry: country }),
      ...(savedPaymentMethodId !== undefined && { savedPaymentMethodId }),
    };
    session.getFormSchema("card", options).then(
      (next) => {
        if (isCurrent) setSchema(next);
      },
      () => {
        if (isCurrent) setSchema(undefined);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [session, country, savedPaymentMethodId]);

  if (schema === undefined) return null;
  return (
    <div>
      {!schema.complete && <p role="status">The billing form may be incomplete.</p>}
      {schema.fields.map((field) => {
        const set = (value: string) => {
          onChange({ ...values, [field.id]: value });
        };
        return (
          <label key={field.id} style={{ display: "block" }}>
            {field.label}
            {field.required && " *"}{" "}
            {field.options === undefined ? (
              <input
                data-field={field.id}
                // An unknown kind renders as text.
                type={field.kind === "email" ? "email" : field.kind === "phone" ? "tel" : "text"}
                autoComplete={field.autocomplete}
                maxLength={field.maxLength}
                placeholder={field.placeholder}
                value={values[field.id] ?? ""}
                onChange={(event) => {
                  set(event.target.value);
                }}
              />
            ) : (
              <select
                data-field={field.id}
                autoComplete={field.autocomplete}
                value={values[field.id] ?? ""}
                onChange={(event) => {
                  set(event.target.value);
                }}
              >
                <option value="" />
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label ?? option.value}
                  </option>
                ))}
              </select>
            )}
          </label>
        );
      })}
    </div>
  );
}

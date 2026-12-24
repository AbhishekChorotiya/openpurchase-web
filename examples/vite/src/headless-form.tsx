// A form built from the form hooks: the fields of `useFormSchema`, the errors of `useFormValidation` and a submit button.
import type { FormField, FormValues, PaymentMethodType } from "@openpurchase/js";
import { useFormSchema, useFormValidation } from "@openpurchase/react";
import { useRef, useState, type ReactNode } from "react";

// The input type of a field kind; every other kind, an unknown one too, renders as text.
const INPUT_TYPES: Readonly<Partial<Record<FormField["kind"], string>>> = {
  email: "email",
  phone: "tel",
};

interface HeadlessFormProps {
  readonly type: PaymentMethodType;
  readonly submitLabel: string;
  /** Called with the values once they validate. */
  readonly onSubmit: (values: FormValues) => Promise<void>;
  /** Compiles the form for a saved card: the fields the merchant may collect. */
  readonly savedPaymentMethodId?: string;
  /** Shown above the fields: the card elements and so on. */
  readonly children?: ReactNode;
}

export function HeadlessForm({
  type,
  submitLabel,
  onSubmit,
  savedPaymentMethodId,
  children,
}: HeadlessFormProps) {
  const [values, setValues] = useState<FormValues>({});
  // The country the schema asked to follow: fields that depend on it (state, postal code) are compiled again.
  const [country, setCountry] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const saved = savedPaymentMethodId === undefined ? {} : { savedPaymentMethodId };
  const { schema, error } = useFormSchema(type, {
    ...(country !== undefined && country !== "" && { billingCountry: country }),
    ...saved,
  });
  const { errors, validate } = useFormValidation(type, saved);

  async function submit() {
    const found = await validate(values);
    // For a saved card the errors are hints: the payment goes on and the server decides (ADR-041, ADR-045).
    if (savedPaymentMethodId === undefined && Object.keys(found).length > 0) {
      const first = schema?.fields.find((field) => field.id in found);
      root.current?.querySelector<HTMLElement>(`[data-field="${first?.id ?? ""}"]`)?.focus();
      return;
    }
    setIsSubmitting(true);
    try {
      await onSubmit(values);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div ref={root}>
      {children}
      {error !== undefined && <p role="alert">Could not load the form.</p>}
      {schema !== null && !schema.complete && <p>Loading the rest of the form…</p>}
      {schema?.fields.map((field) => {
        const set = (value: string) => {
          setValues({ ...values, [field.id]: value });
          if (field.id === schema.dependsOnCountry) setCountry(value);
        };
        const fieldError = errors[field.id];
        return (
          <div key={field.id}>
            <label style={{ display: "block" }}>
              {field.label}
              {field.required && " *"}{" "}
              {field.options === undefined ? (
                <input
                  data-field={field.id}
                  type={INPUT_TYPES[field.kind] ?? "text"}
                  autoComplete={field.autocomplete}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  value={values[field.id] ?? ""}
                  onChange={(event) => {
                    set(event.target.value);
                  }}
                  onBlur={() => void validate(values)}
                />
              ) : (
                <select
                  data-field={field.id}
                  autoComplete={field.autocomplete}
                  value={values[field.id] ?? ""}
                  onChange={(event) => {
                    set(event.target.value);
                  }}
                  onBlur={() => void validate(values)}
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
            {fieldError !== undefined && (
              <span role="alert" data-error-for={field.id} data-error-code={fieldError.code}>
                {fieldError.message}
              </span>
            )}
          </div>
        );
      })}
      <button
        type="button"
        disabled={schema === null || isSubmitting}
        onClick={() => void submit()}
      >
        {isSubmitting ? "Paying…" : submitLabel}
      </button>
    </div>
  );
}

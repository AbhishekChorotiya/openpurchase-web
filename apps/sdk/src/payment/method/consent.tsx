// The consent of the selection: a checkbox to save the method, or the mandate text. What shows is decided by `consentFor`
// in core (through `consentView`), the same function the confirm request reads. Never any value, only the merchant name.
import { CheckboxButton, CheckboxField } from "react-aria-components";

import { methodLabel, type PaymentMessageKey, usePaymentMessage } from "../payment-text.js";
import type { PaymentSnapshot } from "../store/payment-snapshot.js";
import type { PaymentStore } from "../store/payment-store.js";

export interface ConsentProps {
  readonly model: PaymentStore;
  readonly snapshot: PaymentSnapshot;
  readonly isDisabled: boolean;
}

export function Consent({ model, snapshot, isDisabled }: ConsentProps) {
  const message = usePaymentMessage();
  const { consent, isTermsShown } = snapshot.consent;
  const { effective, key, view } = snapshot;
  if (consent.kind === "none" || !view) return null;
  const merchant = view.merchantName ?? message("payment.merchant.fallback");
  const isCard = effective.kind === "method" && effective.method.kind === "card";
  const method = effective.kind === "method" ? methodLabel(message, effective.method.type) : "";
  if (consent.kind === "mandate") {
    if (!isTermsShown) return null;
    const text: PaymentMessageKey = isCard ? "payment.mandate.card" : "payment.mandate.method";
    return (
      <p className="text-caption text-secondary" data-part="help-text">
        {message(text, { merchant, method })}
      </p>
    );
  }
  const methodText: PaymentMessageKey =
    consent.support === "some-connectors"
      ? "payment.consent.save.partial"
      : "payment.consent.save.method";
  const text: PaymentMessageKey = isCard ? "payment.consent.save.card" : methodText;
  return (
    <CheckboxField
      isSelected={snapshot.isSaveRequested}
      isDisabled={isDisabled}
      onChange={(isChecked) => {
        if (key) model.dispatch({ type: "consent", key, isChecked });
      }}
      data-part="checkbox"
    >
      <CheckboxButton className="group flex cursor-pointer items-center gap-inline text-label text-primary data-[disabled]:text-disabled">
        <span
          aria-hidden="true"
          className="flex size-icon shrink-0 items-center justify-center rounded-control border border-border-strong bg-surface text-on-action group-data-[selected]:border-action group-data-[selected]:bg-action group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-offset-1 group-data-[focus-visible]:outline-focus-ring"
        >
          <svg
            viewBox="0 0 12 12"
            className="size-3 fill-none stroke-current group-not-data-[selected]:hidden"
          >
            <path d="M2 6.5 5 9.5 10 3" strokeWidth="2" />
          </svg>
        </span>
        {message(text, { merchant, method })}
      </CheckboxButton>
    </CheckboxField>
  );
}

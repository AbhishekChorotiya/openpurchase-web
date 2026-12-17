// One saved card: a radio row, and, when it is the selection and needs one, its security code input as a SIBLING of the
// radio (nested interactive content would break the radio's name and click target). An expired card is shown disabled.
import { useEffect } from "react";
import { RadioButton, RadioField } from "react-aria-components";

import type { RefObject } from "react";
import {
  SplitFieldElement,
  type SplitFieldHandle,
} from "../../shared/card-inputs/split-field-element.jsx";
import { RADIO_ROW } from "../selection/radio-row-style.js";
import { selectionId } from "../selection/selection-id.js";
import { savedLabel, usePaymentMessage } from "../payment-text.js";
import { BRAND_NAMES } from "../../shared/card-inputs/brand-names.js";
import { isUsable, type ViewSaved } from "../selection/selection-view.js";
import type { PaymentStore } from "../store/payment-store.js";

export interface SavedRowProps {
  readonly model: PaymentStore;
  readonly cvcRef: RefObject<SplitFieldHandle | null>;
  readonly saved: ViewSaved;
  readonly isSelected: boolean;
  readonly isDisabled: boolean;
}

function noop(): void {
  // The security code is the last input of a saved card: there is nothing to advance to.
}

function SavedCvc({ model, cvcRef, saved, isDisabled }: Omit<SavedRowProps, "isSelected">) {
  const message = usePaymentMessage();
  const { id, card } = saved;
  // Leaving the row empties the input, so what it reported goes with it.
  useEffect(
    () => () => {
      model.dispatch({ type: "cvc", id, complete: false, empty: true });
    },
    [model, id],
  );
  return (
    <div
      role="group"
      aria-label={message("payment.saved.cvc.label", {
        brand: card?.brand === undefined ? "" : BRAND_NAMES[card.brand],
        last4: card?.last4 ?? "",
      })}
      className="ps-8 pt-stack"
    >
      <SplitFieldElement
        ref={cvcRef}
        part="cardCvc"
        options={{
          disabled: isDisabled,
          ...(card?.brand !== undefined && { brand: card.brand }),
        }}
        onChange={({ complete, empty }) => {
          model.dispatch({ type: "cvc", id, complete, empty });
        }}
        onAdvance={noop}
      />
    </div>
  );
}

export function SavedRow({ model, cvcRef, saved, isSelected, isDisabled }: SavedRowProps) {
  const message = usePaymentMessage();
  const isUnusable = !isUsable(saved);
  return (
    <div data-part="saved-method" className="flex flex-col">
      <RadioField
        value={selectionId({ kind: "saved", id: saved.id })}
        isDisabled={isDisabled || isUnusable}
      >
        <RadioButton data-part="radio" className={RADIO_ROW}>
          <span>{savedLabel(message, saved)}</span>
          {saved.isDefault && (
            <span className="text-caption text-secondary">{message("payment.saved.default")}</span>
          )}
          {isUnusable && (
            <span className="text-caption text-error">{message("payment.saved.expired")}</span>
          )}
        </RadioButton>
      </RadioField>
      {isSelected && saved.requiresCvc && (
        <SavedCvc model={model} cvcRef={cvcRef} saved={saved} isDisabled={isDisabled} />
      )}
    </div>
  );
}

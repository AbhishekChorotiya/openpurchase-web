// The saved cards as one radio group (the tabs and accordion layouts; the list layout puts the rows in its own group).
import { RadioGroup } from "react-aria-components";

import type { RefObject } from "react";
import { selectionId } from "../selection/selection-id.js";
import { usePaymentMessage } from "../payment-text.js";
import type { ViewSaved } from "../selection/selection-view.js";
import type { PaymentStore } from "../store/payment-store.js";
import type { SplitFieldHandle } from "../../shared/card-inputs/split-field-element.jsx";
import { SavedRow } from "./saved-row.jsx";

export interface SavedGroupProps {
  readonly model: PaymentStore;
  readonly cvcRef: RefObject<SplitFieldHandle | null>;
  readonly saved: readonly ViewSaved[];
  /** The selected saved card, when a saved card is the selection. */
  readonly selectedId: string | undefined;
  readonly isDisabled: boolean;
}

export function SavedGroup({ model, cvcRef, saved, selectedId, isDisabled }: SavedGroupProps) {
  const message = usePaymentMessage();
  return (
    <RadioGroup
      aria-label={message("payment.saved.group.label")}
      value={selectedId === undefined ? null : selectionId({ kind: "saved", id: selectedId })}
      isDisabled={isDisabled}
      onChange={(value) => {
        const picked = saved.find(({ id }) => selectionId({ kind: "saved", id }) === value);
        if (picked) model.dispatch({ type: "select.saved", id: picked.id });
      }}
      data-part="container"
      className="flex flex-col gap-stack"
    >
      {saved.map((row) => (
        <SavedRow
          key={row.id}
          model={model}
          cvcRef={cvcRef}
          saved={row}
          isSelected={row.id === selectedId}
          isDisabled={isDisabled}
        />
      ))}
    </RadioGroup>
  );
}

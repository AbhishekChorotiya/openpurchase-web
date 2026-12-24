// The list layout: ONE React Aria RadioGroup holds the saved cards and the methods, so the arrow keys and Tab treat them
// as one choice. The selected method's panel follows its radio as a sibling; closing the open one is a collapse.
import { Fragment, type ReactNode } from "react";
import { RadioButton, RadioField, RadioGroup } from "react-aria-components";

import { RADIO_ROW } from "../selection/radio-row-style.js";
import { selectionId } from "../selection/selection-id.js";
import { methodLabel, usePaymentMessage } from "../payment-text.js";
import type { ViewSaved } from "../selection/selection-view.js";
import { selectionKeyOf } from "../selection/reducer.js";
import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { MethodsLayoutProps } from "./methods-layout-props.js";

export interface ListLayoutProps extends MethodsLayoutProps {
  readonly saved: readonly ViewSaved[];
  /** The selected saved card, when a saved card is the selection. */
  readonly selectedSavedId: string | undefined;
  readonly onSelectSaved: (saved: ViewSaved) => void;
  readonly savedRow: (saved: ViewSaved) => ReactNode;
}

export function ListLayout({
  methods,
  selected,
  isDisabled,
  onSelect,
  panelFor,
  saved,
  selectedSavedId,
  onSelectSaved,
  savedRow,
}: ListLayoutProps) {
  const message = usePaymentMessage();
  const savedKey: SelectionKey | undefined =
    selectedSavedId === undefined ? undefined : { kind: "saved", id: selectedSavedId };
  const selectedKey = selected ? selectionKeyOf(selected) : savedKey;
  return (
    <RadioGroup
      aria-label={message("payment.group.label")}
      value={selectedKey === undefined ? null : selectionId(selectedKey)}
      isDisabled={isDisabled}
      onChange={(value) => {
        const pickedSaved = saved.find(({ id }) => selectionId({ kind: "saved", id }) === value);
        if (pickedSaved) {
          onSelectSaved(pickedSaved);
          return;
        }
        const picked = methods.find((method) => selectionId(selectionKeyOf(method)) === value);
        if (picked) onSelect(picked);
      }}
      data-part="container"
      className="flex flex-col gap-stack"
    >
      {saved.map((row) => (
        <Fragment key={row.id}>{savedRow(row)}</Fragment>
      ))}
      {methods.map((method) => (
        <div
          key={selectionId(selectionKeyOf(method))}
          data-part="accordion-item"
          className="flex flex-col"
        >
          <RadioField value={selectionId(selectionKeyOf(method))}>
            <RadioButton data-part="radio" className={RADIO_ROW}>
              {methodLabel(message, method.type)}
            </RadioButton>
          </RadioField>
          {selected &&
          selectionId(selectionKeyOf(selected)) === selectionId(selectionKeyOf(method)) ? (
            <div
              role="group"
              aria-label={methodLabel(message, method.type)}
              className="ps-8 pt-stack"
            >
              {panelFor(method)}
            </div>
          ) : null}
        </div>
      ))}
    </RadioGroup>
  );
}

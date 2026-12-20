// The form of the selected method: the card inputs for a card, the method's fields from its projection, and, for a
// redirect method, a line saying the customer is sent away. Until the projection settles the panel is busy and the
// model reports the method as incomplete.
import { useEffect, useSyncExternalStore } from "react";

import { useAddressMessage } from "../../shared/form-render/address-messages.jsx";
import { FieldView } from "../../shared/form-render/field-view.jsx";
import { toRows } from "../../shared/form-render/layout-rows.js";
import { CardElement, type CardElementHandle } from "../../shared/card-inputs/card-element.jsx";
import { methodLabel, usePaymentMessage } from "../payment-text.js";
import type { ViewMethod } from "../selection/selection-view.js";
import type { PaymentStore } from "../store/payment-store.js";
import type { RefObject } from "react";
import { bankLabel, useBankLabels } from "./bank-labels.js";

export interface MethodPanelProps {
  readonly model: PaymentStore;
  readonly cardRef: RefObject<CardElementHandle | null>;
  readonly method: ViewMethod;
  readonly isDisabled: boolean;
}

function CardInputs({
  model,
  cardRef,
  isDisabled,
}: Pick<MethodPanelProps, "model" | "cardRef" | "isDisabled">) {
  // Leaving the card empties its inputs, so what they reported goes with them.
  useEffect(
    () => () => {
      model.dispatch({ type: "card", complete: false, empty: true });
    },
    [model],
  );
  return (
    <CardElement
      ref={cardRef}
      disabled={isDisabled}
      onChange={({ complete, empty }) => {
        model.dispatch({ type: "card", complete, empty });
      }}
    />
  );
}

export function MethodPanel({ model, cardRef, method, isDisabled }: MethodPanelProps) {
  const message = usePaymentMessage();
  const addressMessage = useAddressMessage();
  const banks = useBankLabels();
  const store = model.projectionOf(method);
  const projection = useSyncExternalStore(store.subscribe, store.get);
  const isCard = method.category === "card";
  const isBusy = projection?.complete !== true;
  return (
    <div className="flex flex-col gap-stack" data-part="container" aria-busy={isBusy}>
      {isCard && <CardInputs model={model} cardRef={cardRef} isDisabled={isDisabled} />}
      {isBusy ? (
        <p role="status" className="text-caption text-secondary">
          {message("payment.loading.label")}
        </p>
      ) : (
        <>
          {toRows(projection.fields).map((row) => (
            <div
              key={row.key}
              className={`grid grid-cols-1 gap-inline ${row.className}`}
              {...(row.isPhone && {
                role: "group",
                "aria-label": addressMessage("address.phone.group.label"),
              })}
            >
              {row.fields.map((field) => (
                <FieldView
                  key={field.id}
                  field={field}
                  model={model.values}
                  messages={projection.messages}
                  isDisabled={isDisabled}
                  bank={{
                    label: (code) => bankLabel(banks, code),
                    placeholder: message("payment.bank.placeholder"),
                  }}
                />
              ))}
            </div>
          ))}
          {!isCard && (
            <p className="text-caption text-secondary" data-part="help-text">
              {message("payment.method.redirect.info", {
                method: methodLabel(message, method.type),
              })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

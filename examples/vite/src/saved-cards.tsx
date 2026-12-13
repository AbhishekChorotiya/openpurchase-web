// The customer's saved cards: pick one, enter its security code with CardCvc, pay.
import type { CardFieldElement, FormValues, SavedPaymentMethod } from "@openpurchase/js";
import { CardCvc, usePaymentMethods, usePaymentSession } from "@openpurchase/react";
import { useRef, useState } from "react";

import { BillingFields } from "./billing-fields.js";
import { ConfirmOutcome, confirmOutcome } from "./confirm-outcome.js";
import type { Outcome } from "./confirm-outcome.js";

function describe(method: SavedPaymentMethod): string {
  const card = method.card;
  if (card === undefined) return method.type;
  const month = String(card.expiryMonth).padStart(2, "0");
  return `${card.brand ?? "card"} ending ${card.last4}, ${month}/${card.expiryYear}${card.isExpired ? " (expired)" : ""}`;
}

export function SavedCards() {
  const { session } = usePaymentSession();
  const { savedPaymentMethods } = usePaymentMethods();
  const [selectedId, setSelectedId] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [fields, setFields] = useState<FormValues>({});
  const cvc = useRef<CardFieldElement>(null);

  if (savedPaymentMethods.length === 0) return null;
  const selected = savedPaymentMethods.find((method) => method.id === selectedId);

  const pay = async () => {
    if (session === null || selected === undefined) return;
    try {
      const result = await session.confirm({
        returnUrl: `${location.origin}/return`,
        fields,
        paymentMethod: {
          savedPaymentMethodId: selected.id,
          ...(selected.requiresCvc && cvc.current !== null && { cvc: cvc.current }),
        },
      });
      setOutcome(confirmOutcome(result));
    } catch (thrown) {
      setOutcome({ message: `Integration error: ${String(thrown)}` });
    }
  };

  return (
    <section>
      <h2>Saved cards</h2>
      {savedPaymentMethods.map((method) => (
        <div key={method.id}>
          <label>
            <input
              type="radio"
              name="saved"
              checked={method.id === selectedId}
              disabled={method.card?.isExpired === true}
              onChange={() => {
                setSelectedId(method.id);
              }}
            />{" "}
            {describe(method)}
          </label>
        </div>
      ))}
      {selected?.requiresCvc === true && (
        // The element options are not live: `key` recreates the field for another saved card.
        <CardCvc
          key={selected.id}
          ref={cvc}
          fallbackHeight={44}
          options={selected.card?.brand === undefined ? {} : { brand: selected.card.brand }}
        />
      )}
      {session !== null && selected !== undefined && (
        <div data-testid="saved-card-billing">
          <BillingFields
            key={selected.id}
            session={session}
            values={fields}
            onChange={setFields}
            savedPaymentMethodId={selected.id}
          />
        </div>
      )}
      <button
        type="button"
        disabled={selected === undefined}
        onClick={() => {
          void pay();
        }}
      >
        Pay with saved card
      </button>
      <ConfirmOutcome outcome={outcome} />
    </section>
  );
}

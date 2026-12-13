// Pays with a new card: the combined Card element, or a toggle to the four split fields.
import type { FormValues } from "@openpurchase/js";
import {
  Card,
  CardCvc,
  CardExpiry,
  CardholderName,
  CardNumber,
  usePaymentSession,
} from "@openpurchase/react";
import { useState } from "react";

import { BillingFields } from "./billing-fields.js";
import { ConfirmOutcome, confirmOutcome } from "./confirm-outcome.js";
import type { Outcome } from "./confirm-outcome.js";

export function PayPanel() {
  const { session, state, snapshot, error } = usePaymentSession();
  const [isSplit, setIsSplit] = useState(false);
  // Controlled option: a change reaches the mounted field with `element.update()`, so typed digits stay.
  const [placeholder, setPlaceholder] = useState("Card number");
  const [fields, setFields] = useState<FormValues>({});
  const [isPaying, setIsPaying] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();

  if (state === "loading") return <p>Starting the payment session…</p>;
  if (state === "error") return <p role="alert">Session failed: {String(error)}</p>;

  const pay = async () => {
    if (session === null) return;
    setIsPaying(true);
    try {
      // The outcome is the ConfirmResult; a redirect leaves the page and returns to /return.
      setOutcome(
        confirmOutcome(await session.confirm({ returnUrl: `${location.origin}/return`, fields })),
      );
    } catch (thrown) {
      setOutcome({ message: `Integration error: ${String(thrown)}` });
    } finally {
      setIsPaying(false);
    }
  };

  return (
    <section>
      <h2>New card</h2>
      <label>
        <input
          type="checkbox"
          checked={isSplit}
          onChange={(event) => {
            setIsSplit(event.target.checked);
          }}
        />{" "}
        Split fields
      </label>
      {isSplit ? (
        <div>
          <CardholderName fallbackHeight={44} />
          <CardNumber options={{ placeholder }} fallbackHeight={44} />
          <CardExpiry fallbackHeight={44} />
          <CardCvc fallbackHeight={44} />
        </div>
      ) : (
        <Card fallbackHeight={44} />
      )}
      {isSplit && (
        <button
          type="button"
          onClick={() => {
            setPlaceholder((current) => (current === "Card number" ? "Your card" : "Card number"));
          }}
        >
          Change number placeholder
        </button>
      )}
      {session !== null && (
        <div data-testid="new-card-billing">
          <BillingFields session={session} values={fields} onChange={setFields} />
        </div>
      )}
      <p data-testid="session-state">
        Session state: {state}, payment status: {snapshot?.payment.status ?? "none"}
      </p>
      <button
        type="button"
        disabled={isPaying}
        onClick={() => {
          void pay();
        }}
      >
        {isPaying ? "Paying…" : "Pay"}
      </button>
      <ConfirmOutcome outcome={outcome} />
    </section>
  );
}

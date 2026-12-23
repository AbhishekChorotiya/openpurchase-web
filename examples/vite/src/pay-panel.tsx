// Pays with a new card: the combined Card element, or a toggle to the four split fields.
import {
  Card,
  CardCvc,
  CardExpiry,
  CardholderName,
  CardNumber,
  usePaymentSession,
} from "@openpurchase/react";
import { useState } from "react";

import { ConfirmOutcome, confirmOutcome } from "./confirm-outcome.js";
import type { Outcome } from "./confirm-outcome.js";
import { HeadlessForm } from "./headless-form.js";

export function PayPanel() {
  const { session, state, snapshot, error } = usePaymentSession();
  const [isSplit, setIsSplit] = useState(false);
  // Controlled option: a change reaches the mounted field with `element.update()`, so typed digits stay.
  const [placeholder, setPlaceholder] = useState("Card number");
  const [outcome, setOutcome] = useState<Outcome>();

  if (state === "loading") return <p>Starting the payment session…</p>;
  if (state === "error") return <p role="alert">Session failed: {String(error)}</p>;

  return (
    <section>
      <h2>New card</h2>
      <p data-testid="session-state">
        Session state: {state}, payment status: {snapshot?.payment.status ?? "none"}
      </p>
      <div data-testid="new-card-billing">
        <HeadlessForm
          type="card"
          submitLabel="Pay"
          onSubmit={async (fields) => {
            if (session === null) return;
            try {
              // The outcome is the ConfirmResult; a redirect leaves the page and returns to /return.
              setOutcome(
                confirmOutcome(
                  await session.confirm({ returnUrl: `${location.origin}/return`, fields }),
                ),
              );
            } catch (confirmError) {
              setOutcome({ message: `Integration error: ${String(confirmError)}` });
            }
          }}
        >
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
                setPlaceholder((current) =>
                  current === "Card number" ? "Your card" : "Card number",
                );
              }}
            >
              Change number placeholder
            </button>
          )}
        </HeadlessForm>
      </div>
      <ConfirmOutcome outcome={outcome} />
    </section>
  );
}

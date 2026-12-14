// Klarna without the payment element: the form hooks render its fields, `confirm` names the method and the mock redirects.
import { usePaymentMethods, usePaymentSession } from "@openpurchase/react";
import { useState } from "react";

import { ConfirmOutcome, confirmOutcome } from "./confirm-outcome.js";
import type { Outcome } from "./confirm-outcome.js";
import { HeadlessForm } from "./headless-form.js";

export function KlarnaPanel() {
  const { session } = usePaymentSession();
  const { paymentMethods } = usePaymentMethods();
  const [outcome, setOutcome] = useState<Outcome>();

  // Only a method the payment lists can be paid.
  if (session === null || !paymentMethods.some((method) => method.type === "klarna")) return null;
  return (
    <section data-testid="klarna-billing">
      <h2>Klarna</h2>
      <HeadlessForm
        type="klarna"
        submitLabel="Pay with Klarna"
        onSubmit={async (fields) => {
          try {
            const result = await session.confirm({
              returnUrl: `${location.origin}/return`,
              fields,
              paymentMethod: { type: "klarna" },
            });
            setOutcome(confirmOutcome(result));
          } catch (thrown) {
            setOutcome({ message: `Integration error: ${String(thrown)}` });
          }
        }}
      />
      <ConfirmOutcome outcome={outcome} />
    </section>
  );
}

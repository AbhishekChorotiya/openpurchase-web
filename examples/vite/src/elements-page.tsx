// The checkout with the address element and the payment element: the SDK shows the methods and their fields.
import type {
  PaymentElement as PaymentElementHandle,
  PaymentSessionSnapshot,
} from "@openpurchase/js";
import {
  AddressElement,
  PaymentElement,
  usePaymentSession,
  usePaymentSessionSelector,
} from "@openpurchase/react";
import { useEffect, useState } from "react";

import { CheckoutShell } from "./checkout-shell.js";
import { ConfirmOutcome, confirmOutcome } from "./confirm-outcome.js";
import type { Outcome } from "./confirm-outcome.js";

const LAYOUTS = ["tabs", "accordion", "list"] as const;

// Module level, so the selector hook keeps one function: only a change of the status re-renders its caller.
const selectStatus = (snapshot: PaymentSessionSnapshot | null): string =>
  snapshot?.payment.status ?? "none";

function ElementsCheckout() {
  const { session, state } = usePaymentSession();
  const status = usePaymentSessionSelector(selectStatus);
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]>("tabs");
  // What the elements report: completeness and the selected type, never a value.
  const [isAddressComplete, setIsAddressComplete] = useState(false);
  const [payment, setPayment] = useState({ isComplete: false, selected: "none" });
  // The wallet strip above the methods pays by itself: keep Pay off from the wallet click until it is cancelled or the payment ends.
  const [paymentElement, setPaymentElement] = useState<PaymentElementHandle | null>(null);
  const [isWalletOpen, setIsWalletOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();

  const pay = async () => {
    if (session === null) return;
    setOutcome(undefined);
    try {
      // No `paymentMethod`: the payment element's selection decides. The address is checked for a new card only.
      setOutcome(confirmOutcome(await session.confirm({ returnUrl: `${location.origin}/return` })));
    } catch (thrown) {
      setOutcome({ message: `Integration error: ${String(thrown)}` });
    }
  };

  useEffect(() => {
    if (paymentElement === null || session === null) return undefined;
    const stops = [
      paymentElement.on("click", () => {
        setIsWalletOpen(true);
      }),
      paymentElement.on("cancel", () => {
        setIsWalletOpen(false);
      }),
      session.on("confirmresult", () => {
        setIsWalletOpen(false);
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [paymentElement, session]);

  return (
    <>
      <label>
        Layout{" "}
        <select
          aria-label="Layout"
          value={layout}
          onChange={(event) => {
            setLayout(LAYOUTS.find((option) => option === event.target.value) ?? "tabs");
          }}
        >
          {LAYOUTS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <AddressElement
        options={{ mode: "billing" }}
        onChange={(event) => {
          setIsAddressComplete(event.complete);
        }}
      />
      <PaymentElement
        ref={setPaymentElement}
        options={{ layout }}
        onChange={(event) => {
          setPayment({ isComplete: event.complete, selected: event.selected?.type ?? "none" });
        }}
      />
      <button
        type="button"
        disabled={state !== "ready" || !payment.isComplete || isWalletOpen}
        onClick={() => void pay()}
      >
        {state === "busy" ? "Processing" : "Pay"}
      </button>
      <p data-testid="element-state">
        address: {isAddressComplete ? "complete" : "incomplete"}, payment:{" "}
        {payment.isComplete ? "complete" : "incomplete"} ({payment.selected})
      </p>
      <p data-testid="session-state">
        Session state: {state}, payment status: {status}
      </p>
      <ConfirmOutcome outcome={outcome} />
    </>
  );
}

export function ElementsPage() {
  const scenario = new URLSearchParams(location.search).get("scenario") ?? "payment-element";
  return (
    <main>
      <h1>OpenPurchase React example</h1>
      <p>
        Mock backend. Scenarios: <a href="/">payment-element</a>,{" "}
        <a href="/?scenario=payment-element-saved">payment-element-saved</a>,{" "}
        <a href="/?scenario=three-ds">three-ds</a>,{" "}
        <a href="/?scenario=billing-required-saved">billing-required-saved</a>. The form hooks are
        on <a href="/headless">/headless</a>.
      </p>
      <CheckoutShell scenario={scenario}>
        <ElementsCheckout />
      </CheckoutShell>
    </main>
  );
}

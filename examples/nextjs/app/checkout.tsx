"use client";

import { loadOpenPurchase, type PaymentSessionSnapshot } from "@openpurchase/js";
import {
  AddressElement,
  OpProvider,
  PaymentElement,
  PaymentSessionProvider,
  usePaymentSession,
  usePaymentSessionSelector,
} from "@openpurchase/react";
import { useState } from "react";

import { APP_ORIGIN, LOCAL_MOCK_API, LOCAL_SDK_ORIGIN, SDK_VERSION } from "../dev-config";

interface CheckoutProps {
  readonly clientSecret: string;
  readonly publishableKey: string;
}

// Module level: one load per page. During SSR the promise resolves to null and the provider stays "loading".
let opPromise: ReturnType<typeof loadOpenPurchase> | undefined;
function getOp(publishableKey: string) {
  opPromise ??= loadOpenPurchase(publishableKey, {
    sdkOrigin: LOCAL_SDK_ORIGIN,
    version: SDK_VERSION,
    apiBaseUrl: LOCAL_MOCK_API,
  });
  return opPromise;
}

export function Checkout({ clientSecret, publishableKey }: CheckoutProps) {
  return (
    <OpProvider op={getOp(publishableKey)}>
      <PaymentSessionProvider options={{ clientSecret }}>
        <ElementsCheckout />
      </PaymentSessionProvider>
    </OpProvider>
  );
}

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
  const [message, setMessage] = useState<string>();

  async function pay() {
    if (!session) return;
    setMessage(undefined);
    // No `paymentMethod`: the payment element's selection decides. The address is checked for a new card only.
    const result = await session.confirm({ returnUrl: `${APP_ORIGIN}/return` });
    // A redirect leaves the page before this runs; otherwise the result is the outcome.
    setMessage(result.error ? result.error.message : `Payment ${result.status}.`);
  }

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
        options={{ layout }}
        onChange={(event) => {
          setPayment({ isComplete: event.complete, selected: event.selected?.type ?? "none" });
        }}
      />
      <button
        type="button"
        disabled={state !== "ready" || !payment.isComplete}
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
      {message !== undefined && <p role="status">{message}</p>}
    </>
  );
}

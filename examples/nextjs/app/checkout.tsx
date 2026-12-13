"use client";

import { loadOpenPurchase, type FormValues } from "@openpurchase/js";
import { Card, OpProvider, PaymentSessionProvider, usePaymentSession } from "@openpurchase/react";
import { useState } from "react";

import { BillingFields } from "./billing-fields";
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
        <Card fallbackHeight={44} />
        <PayButton />
      </PaymentSessionProvider>
    </OpProvider>
  );
}

function PayButton() {
  const { session, state, snapshot } = usePaymentSession();
  const [message, setMessage] = useState<string>();
  const [fields, setFields] = useState<FormValues>({});

  async function pay() {
    if (!session) return;
    setMessage(undefined);
    const result = await session.confirm({ returnUrl: `${APP_ORIGIN}/return`, fields });
    // A redirect (3DS) leaves the page before this runs; otherwise the result is the outcome.
    setMessage(result.error ? result.error.message : `Payment ${result.status}.`);
  }

  return (
    <>
      {session !== null && <BillingFields session={session} values={fields} onChange={setFields} />}
      <button type="button" disabled={state !== "ready"} onClick={() => void pay()}>
        {state === "busy" ? "Processing" : "Pay"}
      </button>
      <p data-testid="session-state">
        Session state: {state}, payment status: {snapshot?.payment.status ?? "none"}
      </p>
      {message !== undefined && <p role="status">{message}</p>}
    </>
  );
}

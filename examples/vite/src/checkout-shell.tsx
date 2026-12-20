// What both checkout pages share: the SDK status, the payment (created once) and the session provider.
import { OpProvider, PaymentSessionProvider, useOpenPurchase } from "@openpurchase/react";
import type { ReactNode } from "react";

import { op } from "./op.js";
import { useClientSecret } from "./use-client-secret.js";

function SdkStatus() {
  const { state, error } = useOpenPurchase();
  if (state === "loading") return <p>Loading the SDK…</p>;
  if (state === "unavailable") return <p>The SDK is not available here.</p>;
  if (state === "error") return <p role="alert">Could not load the SDK: {String(error)}</p>;
  return null;
}

interface CheckoutShellProps {
  /** The mock scenario of the payment; null lets the merchant route choose its default. The mock refuses an unknown name. */
  readonly scenario: string | null;
  readonly children: ReactNode;
}

export function CheckoutShell({ scenario, children }: CheckoutShellProps) {
  const payment = useClientSecret(scenario);
  return (
    <OpProvider op={op}>
      <SdkStatus />
      {payment.status === "loading" && <p>Creating the payment…</p>}
      {payment.status === "error" && <p role="alert">{payment.message}</p>}
      {payment.status === "ready" && (
        <PaymentSessionProvider sessionOptions={{ clientSecret: payment.clientSecret }}>
          {children}
        </PaymentSessionProvider>
      )}
    </OpProvider>
  );
}

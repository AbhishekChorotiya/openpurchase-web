"use client";

import type { Elements, PaymentSession, SessionState } from "@openpurchase/js";
import { createContext, type Context } from "react";

/**
 * State of the payment session the provider manages: `loading` until the session is ready, `error` when
 * it could not start, then the session's own `state`, which `usePaymentSession()` keeps current. Outcomes
 * of a payment come from `ConfirmResult`.
 * @since 0.1.0
 */
export type PaymentSessionStatus = "loading" | "error" | SessionState;

export interface PaymentSessionContextValue {
  readonly session: PaymentSession | null;
  readonly elements: Elements | null;
  /** Where the provider stands when it settled; the live session state is read through the session itself. */
  readonly state: PaymentSessionStatus;
  readonly error?: unknown;
}

export const PaymentSessionContext: Context<PaymentSessionContextValue | null> =
  createContext<PaymentSessionContextValue | null>(null);

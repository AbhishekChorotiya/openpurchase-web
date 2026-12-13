"use client";

import type { PaymentSession, PaymentSessionSnapshot } from "@openpurchase/js";
import { useContext, useMemo, useSyncExternalStore } from "react";

import { PaymentSessionContext, type PaymentSessionStatus } from "./payment-session-context.js";

function subscribeNothing(): () => void {
  return noop;
}

function noop(): void {
  // Nothing to unsubscribe from.
}

function getNoSnapshot(): null {
  return null;
}

/**
 * Reads the session `PaymentSessionProvider` created. Call `session.confirm(...)` on it to pay.
 *
 * `state` follows the session: it is `busy` during every `confirm()`, `expired` after expiry and
 * `destroyed` after teardown, and `error` when the session could not start. `snapshot` is the session's
 * current `PaymentSessionSnapshot` (`null` until the session is ready), so `snapshot.payment.status`
 * is live. Read the outcome of a payment from the `ConfirmResult`.
 * @throws Error when called outside a `PaymentSessionProvider`
 * @since 0.1.0
 */
export function usePaymentSession(): {
  readonly session: PaymentSession | null;
  readonly state: PaymentSessionStatus;
  readonly snapshot: PaymentSessionSnapshot | null;
  readonly error: unknown;
} {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("usePaymentSession must be used inside <PaymentSessionProvider>.");
  const session = context.session;
  // One stable function per session, so React does not resubscribe on every render. The server and the
  // hydrating render read the provider's settled state (the session is null until the client's effect ran).
  const subscribe = useMemo(
    () => (session ? (listener: () => void) => session.subscribe(listener) : subscribeNothing),
    [session],
  );
  const live = useSyncExternalStore(
    subscribe,
    session ? () => session.getSnapshot().state : () => context.state,
    () => context.state,
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    session ? () => session.getSnapshot() : getNoSnapshot,
    getNoSnapshot,
  );
  // A provider `error` (elements failed, `elements.update` failed) outranks the session's live state.
  const state = context.state === "error" ? "error" : session ? live : context.state;
  return { session, state, snapshot, error: context.error };
}

"use client";

import type {
  AvailablePaymentMethod,
  PaymentMethodsChangeEvent,
  PaymentSession,
  SavedPaymentMethod,
} from "@openpurchase/js";
import { useContext, useMemo, useSyncExternalStore } from "react";

import { PaymentSessionContext } from "../providers/payment-session-context.js";

interface Snapshot {
  readonly paymentMethods: readonly AvailablePaymentMethod[];
  readonly savedPaymentMethods: readonly SavedPaymentMethod[];
}

interface Store {
  readonly subscribe: (onChange: () => void) => () => void;
  readonly getSnapshot: () => Snapshot;
}

// One frozen object for the server and for "no session yet", so the snapshot is referentially stable.
const EMPTY: Snapshot = Object.freeze({
  paymentMethods: Object.freeze([]),
  savedPaymentMethods: Object.freeze([]),
});

function getEmptySnapshot(): Snapshot {
  return EMPTY;
}

function createStore(session: PaymentSession): Store {
  let snapshot: Snapshot = {
    paymentMethods: session.paymentMethods,
    savedPaymentMethods: session.savedPaymentMethods,
  };
  const update = (next: PaymentMethodsChangeEvent): void => {
    snapshot = {
      paymentMethods: next.paymentMethods,
      savedPaymentMethods: next.savedPaymentMethods,
    };
  };
  return {
    subscribe: (onChange) => {
      // Every snapshot (a `busy` flip during a confirm included) re-creates the mirrored lists, so this can
      // fire one extra `onChange`; the snapshot then holds equal lists and React renders again at worst.
      // Catch a change that happened between render and subscribe.
      if (
        session.paymentMethods !== snapshot.paymentMethods ||
        session.savedPaymentMethods !== snapshot.savedPaymentMethods
      ) {
        update(session);
        onChange();
      }
      return session.on("paymentmethodschange", (change) => {
        update(change);
        onChange();
      });
    },
    getSnapshot: () => snapshot,
  };
}

/**
 * The session's available and saved payment methods, kept current after `session.refresh()`.
 * Empty on the server and until the session is ready.
 * @throws Error when called outside a `PaymentSessionProvider`
 * @since 0.1.0
 */
export function usePaymentMethods(): {
  readonly paymentMethods: readonly AvailablePaymentMethod[];
  readonly savedPaymentMethods: readonly SavedPaymentMethod[];
} {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("usePaymentMethods must be used inside <PaymentSessionProvider>.");
  const session = context.session;
  const store = useMemo(() => (session ? createStore(session) : null), [session]);
  return useSyncExternalStore(
    store ? store.subscribe : subscribeNothing,
    store ? store.getSnapshot : getEmptySnapshot,
    getEmptySnapshot,
  );
}

function subscribeNothing(): () => void {
  return noop;
}

function noop(): void {
  // Nothing to unsubscribe from.
}

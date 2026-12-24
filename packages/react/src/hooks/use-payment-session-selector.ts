"use client";

import type { PaymentSessionSnapshot } from "@openpurchase/js";
import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { PaymentSessionContext } from "../providers/payment-session-context.js";

function subscribeNothing(): () => void {
  return noop;
}

function noop(): void {
  // Nothing to unsubscribe from.
}

interface Memo<T> {
  readonly snapshot: PaymentSessionSnapshot | null;
  readonly selection: T;
}

/**
 * Reads one slice of the snapshot; the component renders only when it changes. `select` gets `null`
 * until the session is ready and must be pure (module-level or `useCallback`); for an object slice pass
 * `isEqual` (default `Object.is`). A throw reaches the nearest error boundary.
 * @throws Error when called outside a `PaymentSessionProvider`
 * @since 0.1.0
 */
export function usePaymentSessionSelector<T>(
  select: (snapshot: PaymentSessionSnapshot | null) => T,
  isEqual: (previous: T, next: T) => boolean = Object.is,
): T {
  const context = useContext(PaymentSessionContext);
  if (!context) {
    throw new Error("usePaymentSessionSelector must be used inside <PaymentSessionProvider>.");
  }
  const session = context.session;
  // The last committed selection: equality holds across a changed `select`.
  const committed = useRef<{ readonly value: T } | null>(null);
  const subscribe = useMemo(
    () => (session ? (listener: () => void) => session.subscribe(listener) : subscribeNothing),
    [session],
  );
  // The memo cell is per closure, so render writes nothing shared.
  const [getSelection, getServerSelection] = useMemo(() => {
    const cell: { memo?: Memo<T> } = {};
    const read = (snapshot: PaymentSessionSnapshot | null): T => {
      const memo = cell.memo;
      if (memo && Object.is(memo.snapshot, snapshot)) return memo.selection;
      const next = select(snapshot);
      const previous = memo ? { value: memo.selection } : committed.current;
      const selection = previous && isEqual(previous.value, next) ? previous.value : next;
      cell.memo = { snapshot, selection };
      return selection;
    };
    return [() => read(session ? session.getSnapshot() : null), () => read(null)] as const;
  }, [session, select, isEqual]);
  const value = useSyncExternalStore(subscribe, getSelection, getServerSelection);
  useEffect(() => {
    committed.current = { value };
  }, [value]);
  return value;
}

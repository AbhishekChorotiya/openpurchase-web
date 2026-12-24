"use client";

import type { OpenPurchase } from "@openpurchase/js";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import { OpContext, type OpContextValue } from "./op-context.js";

/**
 * Props of {@link OpProvider}.
 * @since 0.1.0
 */
export interface OpProviderProps {
  /**
   * What `loadOpenPurchase()` returned, or an instance. Create the promise once (at module level or
   * with `useMemo`), because a new promise per render restarts the wait.
   */
  readonly op: OpenPurchase | null | Promise<OpenPurchase | null>;
  /** The part of your page that uses the instance: `useOpenPurchase()` and `PaymentSessionProvider` work inside it. */
  readonly children?: ReactNode;
}

interface Settled {
  readonly source: OpProviderProps["op"];
  readonly value: OpContextValue;
}

const LOADING: OpContextValue = { state: "loading", op: null };

/**
 * Provides the `OpenPurchase` instance to the hooks and providers below. The first render is always
 * `loading`, on the server and in the browser, so hydration matches.
 * @since 0.1.0
 */
export function OpProvider({ op, children }: OpProviderProps): ReactElement {
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    let isCancelled = false;
    Promise.resolve(op).then(
      (resolved) => {
        if (isCancelled) return;
        const value: OpContextValue = resolved
          ? { state: "ready", op: resolved }
          : { state: "unavailable", op: null };
        setSettled({ source: op, value });
      },
      (error: unknown) => {
        if (isCancelled) return;
        setSettled({ source: op, value: { state: "error", op: null, error } });
      },
    );
    return () => {
      isCancelled = true;
    };
  }, [op]);

  // A result for an earlier `op` is not this `op`'s result.
  const value = settled?.source === op ? settled.value : LOADING;
  return <OpContext value={value}>{children}</OpContext>;
}

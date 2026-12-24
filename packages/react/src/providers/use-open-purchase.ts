"use client";

import type { OpenPurchase } from "@openpurchase/js";
import { useContext } from "react";

import { OpContext, type OpState } from "./op-context.js";

/**
 * Reads the instance `OpProvider` is waiting for.
 * @throws Error when called outside an `OpProvider`
 * @since 0.1.0
 */
export function useOpenPurchase(): {
  readonly op: OpenPurchase | null;
  readonly state: OpState;
  readonly error: unknown;
} {
  const context = useContext(OpContext);
  if (!context) throw new Error("useOpenPurchase must be used inside <OpProvider>.");
  return { op: context.op, state: context.state, error: context.error };
}

"use client";

import type { OpenPurchase } from "@openpurchase/js";
import { createContext, type Context } from "react";

/**
 * Where the `OpenPurchase` instance is: `loading` until the promise settles, `ready` with an instance,
 * `unavailable` when it resolved `null` (no browser), `error` when it rejected.
 * @since 0.1.0
 */
export type OpState = "loading" | "ready" | "unavailable" | "error";

export interface OpContextValue {
  readonly state: OpState;
  readonly op: OpenPurchase | null;
  readonly error?: unknown;
}

export const OpContext: Context<OpContextValue | null> = createContext<OpContextValue | null>(null);

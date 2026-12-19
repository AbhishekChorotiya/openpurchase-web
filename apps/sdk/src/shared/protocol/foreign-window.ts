// Single checked entry point for `message` events from a window we do not control (source, origin, size, schema).
import * as z from "zod/mini";

import { serializedLength } from "./message-size.js";

export type ForeignRejection = "source" | "origin" | "size" | "schema";

interface Entry {
  readonly source: unknown;
  readonly origins: readonly string[];
  readonly maxBytes: number;
  // Closure over the caller's schema and handler, so the data keeps its type: parses, and on success stops the entry and delivers.
  readonly accept: (data: unknown) => boolean;
  readonly onReject: ((reason: ForeignRejection) => void) | undefined;
  readonly stop: () => void;
}

// One window listener serves every entry: added on the first, removed with the last.
const entries = new Set<Entry>();

function dispatch(event: MessageEvent): void {
  for (const entry of [...entries]) {
    // SECURITY: the reason is reported, never the payload.
    const reject = (reason: ForeignRejection): void => {
      entry.onReject?.(reason);
    };
    // SECURITY: the exact window we created, not just any window on the right origin.
    // Other windows (the loader's own links) are not for this entry, so they are skipped, not reported.
    if (event.source !== entry.source) continue;
    if (!entry.origins.includes(event.origin)) {
      reject("origin");
      continue;
    }
    let size: number;
    try {
      size = serializedLength(event.data);
    } catch {
      reject("schema");
      continue;
    }
    if (size > entry.maxBytes) {
      reject("size");
      continue;
    }
    // First valid message wins.
    if (!entry.accept(event.data)) reject("schema");
  }
}

export function listenToForeignWindow<S extends z.ZodMiniType>(options: {
  /** The window the message must come from, captured before it navigates. */
  source: unknown;
  /** Exact origins, never `*`. */
  origins: readonly string[];
  schema: S;
  maxBytes: number;
  signal: AbortSignal;
  onMessage: (data: z.output<S>) => void;
  onReject?: (reason: ForeignRejection) => void;
}): void {
  const { source, origins, schema, maxBytes, signal, onMessage, onReject } = options;
  if (signal.aborted) return;
  // SECURITY: without a window to match, a message with a null `event.source` would pass the check.
  if (source === null || source === undefined) {
    onReject?.("source");
    return;
  }
  const stop = (): void => {
    signal.removeEventListener("abort", stop);
    if (!entries.delete(entry)) return;
    if (entries.size === 0) window.removeEventListener("message", dispatch);
  };
  const accept = (data: unknown): boolean => {
    const parsed = z.safeParse(schema, data);
    if (!parsed.success) return false;
    stop();
    onMessage(parsed.data);
    return true;
  };
  const entry: Entry = { source, origins, maxBytes, accept, onReject, stop };
  if (entries.size === 0) window.addEventListener("message", dispatch);
  entries.add(entry);
  signal.addEventListener("abort", stop);
}

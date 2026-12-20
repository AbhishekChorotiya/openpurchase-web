// The presentation options a frame receives from the loader, read and merged without trusting their shape.
import { field } from "./field.js";
import { isRecord } from "@openpurchase/core/lib";

const KEYS = ["appearance", "fonts", "locale", "localeOverrides"] as const;

/** The options as received: unvalidated, since the frame is the trust boundary. */
export type PresentationPayload = Partial<Record<(typeof KEYS)[number], unknown>>;

/** Copies only the known keys out of a received payload. */
export function readPresentation(payload: unknown): PresentationPayload {
  const result: PresentationPayload = {};
  if (!isRecord(payload)) return result;
  for (const key of KEYS) if (Object.hasOwn(payload, key)) result[key] = field(payload, key);
  return result;
}

/** An update keeps what it omits and replaces what it gives. */
export function mergePresentation(
  current: PresentationPayload,
  update: PresentationPayload,
): PresentationPayload {
  return { ...current, ...update };
}

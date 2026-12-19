// Size and type probes for incoming messages, run before the payload is parsed.

const MAX_REPORTED_TYPE_LENGTH = 64;

/** Serialized length in characters; throws if the data cannot be serialized (e.g. circular). */
export function serializedLength(data: unknown): number {
  // Structured clone has no size API; the JSON length is a close, cheap upper-bound proxy.
  return lengthOf(JSON.stringify(data));
}

// `JSON.stringify(undefined)` is `undefined`, although typed as a string.
const lengthOf = (text: string | undefined): number => text?.length ?? 0;

/** The message `type`, truncated for reports, or "" when there is none. */
export function typeOf(data: unknown): string {
  if (typeof data !== "object" || data === null || !Object.hasOwn(data, "type")) return "";
  const type: unknown = Reflect.get(data, "type");
  return typeof type === "string" ? type.slice(0, MAX_REPORTED_TYPE_LENGTH) : "";
}

/** Unserializable data counts as too large. */
export function isTooLarge(data: unknown, maxBytes: number): boolean {
  try {
    return serializedLength(data) > maxBytes;
  } catch {
    return true;
  }
}

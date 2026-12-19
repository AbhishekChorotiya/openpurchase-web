// Warning text for dropped appearance items: names only, never the merchant's values.

/** A merchant-chosen name made safe to print: short, with anything unusual replaced. */
export function safeName(name: string): string {
  return name.slice(0, 40).replace(/[^\w.:-]/g, "?");
}

/** True when `value` is one of the declared `list` (a literal list narrows the string to its union). */
export function isOneOf<Value extends string>(
  list: readonly Value[],
  value: string,
): value is Value {
  return list.some((item) => item === value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for control characters, zero-width and bidi controls, and line separators: none belongs in a style value or font URL. */
export function hasForbiddenChars(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (
      code < 0x20 ||
      code === 0x7f ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

/** Keys that could reach `Object.prototype` when used as property names. */
export function isUnsafeKey(key: string): boolean {
  return key === "__proto__" || key === "constructor" || key === "prototype";
}

/** An own property of `record`, never one inherited from a prototype. */
export function field(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

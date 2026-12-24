// Structural gate for `elements(options)` and `elements.update(options)`; the frames do the full validation.
import { type ElementsOptions, IntegrationError } from "@openpurchase/core/public";

export type ParsedPresentation = { -readonly [Key in keyof ElementsOptions]: ElementsOptions[Key] };

// Bytes of appearance, fonts and overrides together: the wire cap is larger, so a valid input is never dropped.
const MAX_BYTES = 24 * 1024;
const MAX_DEPTH = 10;
const MAX_NODES = 4000;
// Keys that would reach a prototype if a receiver assigned them.
const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isOverrides = (value: unknown): boolean =>
  isObject(value) &&
  Object.keys(value).length <= 8 &&
  Object.entries(value).every(
    ([tag, messages]) =>
      tag.length > 1 &&
      tag.length < 36 &&
      isObject(messages) &&
      Object.keys(messages).length <= 64 &&
      Object.values(messages).every((text) => typeof text === "string" && text.length <= 256),
  );

// Shape caps per key; anything not listed is an unknown option.
const SHAPES: Readonly<Record<string, (value: unknown) => boolean>> = {
  appearance: isObject,
  fonts: (value) => Array.isArray(value) && value.length <= 8 && value.every(isObject),
  locale: (value) => typeof value === "string" && value.length > 1 && value.length < 36,
  localeOverrides: isOverrides,
};

/** Copies `options` after checking it is plain data within the caps; throws `invalid_option` otherwise. */
export function parsePresentation(options: unknown, source: string): ParsedPresentation {
  const fail = (what: string): never => {
    throw new IntegrationError("invalid_option", `${source}: ${what}.`);
  };
  let nodes = 0;
  // SECURITY: reads data properties only, so a getter or `toJSON` on a merchant's object never runs here.
  const copy = (value: unknown, depth: number): unknown => {
    nodes += 1;
    if (depth > MAX_DEPTH || nodes > MAX_NODES) return fail("the options are too large");
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return copyList(value, depth);
    if (!isObject(value)) return fail("not plain data");
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return fail("not plain data");
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || FORBIDDEN_KEYS.includes(key)) {
        return fail("not plain data");
      }
      if (descriptor.value !== undefined) result[key] = copy(descriptor.value, depth + 1);
    }
    return result;
  };

  // SECURITY: the length is capped before any iteration, and holes and accessors fail.
  function copyList(list: readonly unknown[], depth: number): unknown {
    if (list.length > MAX_NODES) return fail("the options are too large");
    const items: unknown[] = [];
    for (let index = 0; index < list.length; index += 1) {
      const item = Object.getOwnPropertyDescriptor(list, index);
      if (!item || !("value" in item)) return fail("not plain data");
      items.push(copy(item.value, depth + 1));
    }
    return items;
  }

  const input = copy(options, 0);
  if (!isObject(input)) return fail("pass an options object");
  // A Proxy cannot be cloned, which is how one is told from a plain object.
  try {
    structuredClone(options);
  } catch {
    fail("not plain data");
  }
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(SHAPES, key) || !SHAPES[key]?.(value)) fail(`invalid option \`${key}\``);
  }
  const { appearance, fonts, localeOverrides } = input;
  if (
    new TextEncoder().encode(JSON.stringify({ appearance, fonts, localeOverrides })).length >
    MAX_BYTES
  ) {
    fail("the appearance, fonts and overrides exceed 24 KB");
  }
  return input;
}

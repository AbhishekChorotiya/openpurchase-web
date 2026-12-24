// Merchant text overrides: validates the untrusted `localeOverrides` input and fills a message's declared placeholders.
import { en, type MessageKey } from "./catalogs.js";
import { LOCALE_TAG } from "./resolve.js";
import { isRecord } from "@openpurchase/core/lib";

const MAX_OVERRIDE_TAGS = 8;
const MAX_OVERRIDE_KEYS = 64;
const MAX_OVERRIDE_LENGTH = 256;
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

export type Overrides = ReadonlyMap<string, ReadonlyMap<string, string>>;

// Control characters and bidi controls would let a replacement text spoof its neighbours.
const FORBIDDEN_CODE_RANGES: readonly (readonly [first: number, last: number])[] = [
  [0x0000, 0x001f], // C0 control characters
  [0x007f, 0x007f], // DEL
  [0x200b, 0x200f], // zero-width characters and left-to-right / right-to-left marks
  [0x2028, 0x202e], // line and paragraph separators, bidi embeddings and overrides
  [0x2066, 0x2069], // bidi isolates
  [0xfeff, 0xfeff], // byte order mark / zero-width no-break space
];

function hasForbiddenChars(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (FORBIDDEN_CODE_RANGES.some(([first, last]) => code >= first && code <= last)) return true;
  }
  return false;
}

function isValidOverrideText(text: unknown): text is string {
  return (
    typeof text === "string" &&
    text.length > 0 &&
    text.length <= MAX_OVERRIDE_LENGTH &&
    !hasForbiddenChars(text)
  );
}

// The key is untrusted, so the issue shows it cut short and with unusual characters masked.
function describeRejectedKey(overrideTag: string, key: string): string {
  const shownKey = key.slice(0, 40).replace(/[^\w.-]/g, "?");
  const reason = Object.hasOwn(en, key) ? "invalid text for" : "unknown key";
  return `localeOverrides.${overrideTag}: ${reason} ${shownKey}`;
}

function parseLocaleTexts(
  overrideTag: string,
  entries: object,
  issues: string[],
): Map<string, string> {
  const texts = new Map<string, string>();
  for (const [key, text] of Object.entries(entries).slice(0, MAX_OVERRIDE_KEYS)) {
    if (Object.hasOwn(en, key) && isValidOverrideText(text)) texts.set(key, text);
    else issues.push(describeRejectedKey(overrideTag, key));
  }
  return texts;
}

/** Keeps the valid part of `input`; every dropped tag or key is named in `issues`. */
export function parseOverrides(input: unknown, issues: string[]): Overrides {
  const result = new Map<string, Map<string, string>>();
  if (input === undefined) return result;
  if (!isRecord(input)) {
    issues.push("localeOverrides: not an object");
    return result;
  }
  for (const [overrideTag, entries] of Object.entries(input).slice(0, MAX_OVERRIDE_TAGS)) {
    if (!LOCALE_TAG.test(overrideTag) || typeof entries !== "object" || entries === null) {
      issues.push("localeOverrides: invalid locale entry");
      continue;
    }
    result.set(overrideTag.toLowerCase(), parseLocaleTexts(overrideTag, entries, issues));
  }
  return result;
}

// Only placeholders the source message declares are substituted; everything else in an override is literal.
function declaredArguments(key: MessageKey): Set<string> {
  // The source is plain text in tests and a parsed message in the build, so both shapes are read.
  const source = JSON.stringify(en[key]);
  return new Set(
    [...source.matchAll(/\{(\w+)[,}]|"type":1,"value":"(\w+)"/g)].map(
      (match) => match[1] ?? match[2] ?? "",
    ),
  );
}

/** Fills the `{name}` placeholders of `text` that the message `key` declares and `values` supplies. */
export function substituteDeclared(
  key: MessageKey,
  text: string,
  values: Readonly<Record<string, string | number>> | undefined,
): string {
  const declared = declaredArguments(key);
  return text.replace(PLACEHOLDER_PATTERN, (placeholder, name: string) =>
    declared.has(name) && values?.[name] !== undefined ? String(values[name]) : placeholder,
  );
}

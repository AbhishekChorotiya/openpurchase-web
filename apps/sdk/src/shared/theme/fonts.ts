// Validates merchant font descriptors and loads them with the FontFace API; never emits @font-face or CSS.

import { isOneOf, isRecord, ownProperty } from "@openpurchase/core/lib";
import { hasForbiddenChars, safeName } from "./record-guards.js";

const MAX_FONTS = 8;
const MAX_SOURCE_LENGTH = 2048;
const LOAD_TIMEOUT_MS = 5000;
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
const WEIGHT = /^(normal|bold|[1-9]\d{0,3})$/;
const STYLES = new Set(["normal", "italic", "oblique"]);
const DISPLAYS = [
  "auto",
  "block",
  "swap",
  "fallback",
  "optional",
] as const satisfies readonly FontDisplay[];
// CSS-wide keywords and generic families cannot name a font face.
const RESERVED_FAMILIES = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
  "default",
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
]);
const FORBIDDEN_SOURCE_CHARS = /["\\\s?#]/;
const KNOWN_KEYS = new Set(["family", "src", "weight", "style", "display"]);

export interface ValidFont {
  readonly family: string;
  /** A normalized `https:` URL on an allowed origin. */
  readonly src: string;
  readonly weight: string;
  readonly style: string;
  readonly display: FontDisplay;
}

export interface FontValidation {
  readonly fonts: readonly ValidFont[];
  readonly issues: readonly string[];
}

/** Checks `fonts` against the allowed origins; invalid entries are dropped and named in `issues`. */
export function validateFonts(fonts: unknown, allowedOrigins: readonly string[]): FontValidation {
  const issues: string[] = [];
  if (fonts === undefined) return { fonts: [], issues };
  if (!Array.isArray(fonts)) return { fonts: [], issues: ["fonts: not a list"] };
  if (fonts.length > MAX_FONTS) issues.push("fonts: too many, extra ones ignored");
  const valid: ValidFont[] = [];
  const seen = new Set<string>();
  fonts.slice(0, MAX_FONTS).forEach((entry: unknown, index) => {
    const font = validateFont(entry, allowedOrigins);
    if (typeof font === "string") {
      issues.push(`fonts[${index}]: ${font}`);
      return;
    }
    const identity = `${font.family.toLowerCase()}|${font.weight}|${font.style}`;
    if (seen.has(identity)) {
      issues.push(`fonts[${index}]: duplicate family, weight and style`);
      return;
    }
    seen.add(identity);
    valid.push(font);
  });
  return { fonts: valid, issues };
}

function validateFont(entry: unknown, allowedOrigins: readonly string[]): ValidFont | string {
  if (!isRecord(entry)) return "not an object";
  const unknownKey = Object.keys(entry).find((key) => !KNOWN_KEYS.has(key));
  if (unknownKey !== undefined) return `${safeName(unknownKey)} is not an option`;
  const family = ownProperty(entry, "family");
  const source = ownProperty(entry, "src");
  const weight = ownProperty(entry, "weight") ?? "400";
  const style = ownProperty(entry, "style") ?? "normal";
  const display = ownProperty(entry, "display") ?? "swap";
  if (typeof family !== "string" || !FAMILY.test(family)) return "invalid family";
  if (RESERVED_FAMILIES.has(family.toLowerCase())) return "reserved family name";
  if (typeof weight !== "string" || !WEIGHT.test(weight) || Number(weight) > 1000) {
    return "invalid weight";
  }
  if (typeof style !== "string" || !STYLES.has(style)) return "invalid style";
  if (typeof display !== "string" || !isOneOf(DISPLAYS, display)) return "invalid display";
  const href = fontHref(source, allowedOrigins);
  return href === undefined
    ? "src is not an allowed https URL"
    : { family, src: href, weight, style, display };
}

// SECURITY: a font file is a fetch from inside the card frame, so only allowlisted https origins without
// queries or fragments are accepted, and the URL handed to the browser is the parsed one.
function fontHref(source: unknown, allowedOrigins: readonly string[]): string | undefined {
  if (
    typeof source !== "string" ||
    source.length > MAX_SOURCE_LENGTH ||
    FORBIDDEN_SOURCE_CHARS.test(source) ||
    hasForbiddenChars(source)
  ) {
    return undefined;
  }
  try {
    const url = new URL(source);
    const isAllowed =
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      allowedOrigins.includes(url.origin);
    return isAllowed ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Loads each font into the document, giving up after a timeout. A failure leaves the base family in use
 * and is reported by name. Faces from an earlier call are removed first.
 */
export async function loadFonts(
  targetDocument: Document,
  fonts: readonly ValidFont[],
  previous: readonly FontFace[],
): Promise<{ faces: FontFace[]; failed: string[] }> {
  for (const face of previous) targetDocument.fonts.delete(face);
  const faces: FontFace[] = [];
  const failed: string[] = [];
  await Promise.all(
    fonts.map(async (font) => {
      try {
        const face = new FontFace(font.family, `url("${font.src}")`, {
          weight: font.weight,
          style: font.style,
          display: font.display,
        });
        await withTimeout(face.load(), LOAD_TIMEOUT_MS);
        targetDocument.fonts.add(face);
        faces.push(face);
      } catch {
        failed.push(`fonts: ${font.family} did not load`);
      }
    }),
  );
  return { faces, failed };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("timeout"));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("failed"));
      },
    );
  });
}

// Compiles merchant `parts` styles into `[data-part]` rules from fixed enums; merchant text never reaches a selector.

import { isVisibleColor, sanitizeValue } from "./css-value.js";
import { isOneOf, isRecord, ownProperty } from "@openpurchase/core/lib";
import { isUnsafeKey, safeName } from "./record-guards.js";

const MAX_SELECTORS = 64;
// `field` and `brand` are internal and cannot be styled; parts with no component yet match nothing.
const PART_NAMES = [
  "input",
  "label",
  "error-text",
  "help-text",
  "select",
  "checkbox",
  "radio",
  "tab",
  "tab-icon",
  "tab-label",
  "accordion-item",
  "saved-method",
  "button",
  "link",
  "container",
  "divider",
  "wallet-row",
] as const;
// Canonical order, so the cascade never depends on the merchant's key order.
const STATE_NAMES = [
  "hover",
  "focus-visible",
  "active",
  "disabled",
  "invalid",
  "checked",
  "selected",
] as const;
const PSEUDO_NAMES = ["placeholder", "selection"] as const;
// React Aria data attributes first, then the native pseudo-classes the plain card inputs need.
type StateName = (typeof STATE_NAMES)[number];

const STATE_SELECTORS: Readonly<Record<(typeof STATE_NAMES)[number], readonly string[]>> = {
  hover: ["[data-hovered]", ":hover"],
  "focus-visible": ["[data-focus-visible]", ":focus-visible"],
  active: ["[data-pressed]", ":active"],
  disabled: ["[data-disabled]", ":disabled"],
  invalid: ["[data-invalid]", '[aria-invalid="true"]', ":invalid"],
  checked: ["[data-selected]", ":checked"],
  selected: ["[data-selected]", '[aria-selected="true"]'],
};
const PROPERTIES = [
  "color",
  "backgroundColor",
  "caretColor",
  "accentColor",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textTransform",
  "textDecoration",
  "border",
  "borderColor",
  "borderWidth",
  "borderStyle",
  "borderRadius",
  "padding",
  "paddingBlock",
  "paddingBlockStart",
  "paddingBlockEnd",
  "paddingInline",
  "paddingInlineStart",
  "paddingInlineEnd",
  "boxShadow",
  "outline",
  "outlineColor",
  "outlineWidth",
  "outlineStyle",
  "outlineOffset",
  "transition",
  "transitionDuration",
  "transitionTimingFunction",
] as const;
const LENGTH_PROPERTIES = new Set<string>([
  "fontSize",
  "letterSpacing",
  "borderWidth",
  "borderRadius",
  "paddingBlock",
  "paddingBlockStart",
  "paddingBlockEnd",
  "paddingInline",
  "paddingInlineStart",
  "paddingInlineEnd",
  "padding",
  "outlineWidth",
  "outlineOffset",
]);
const MAX_BORDER_PX = 8;
// Upper bounds in px, so a part cannot inflate the frame (1em letter spacing is 16px).
const MAX_PX: Readonly<Record<string, number>> = {
  fontSize: 48,
  letterSpacing: 16,
  borderWidth: MAX_BORDER_PX,
  padding: 64,
  paddingBlock: 64,
  paddingBlockStart: 64,
  paddingBlockEnd: 64,
  paddingInline: 64,
  paddingInlineStart: 64,
  paddingInlineEnd: 64,
};
const MIN_OUTLINE_PX = 2;
const MAX_LAYERS = 3;
const MAX_SHADOW_PX = 32;
const MAX_SECONDS = 1;
const OUTLINE_STYLES = new Set(["solid", "dashed", "double", "auto"]);
// The focus ring's own tokens are the only variables an outline may use, and both are clamped.
const FOCUS_WIDTH_VAR = "var(--op-border-width-focus)";
const FOCUS_COLOUR_VAR = "var(--op-color-focus-ring)";
const WIDTH = /^(\d*\.?\d+)(px|rem|em)$/;
const OFFSET = /^(-?)(\d*\.?\d+)(px|rem|em)$/;

export interface CompiledParts {
  readonly css: string;
  readonly issues: readonly string[];
}

interface Variant {
  readonly suffix: string;
  readonly state?: StateName;
  readonly pseudo?: string;
}

// The selector keys a part accepts: the part alone, with one state, or with one pseudo-element.
const VARIANTS: readonly Variant[] = [
  { suffix: "" },
  ...STATE_NAMES.map((state) => ({ suffix: `:${state}`, state })),
  ...PSEUDO_NAMES.map((pseudo) => ({ suffix: `::${pseudo}`, pseudo })),
];

/** Compiles `parts` to rule text meant for the `op.merchant` layer. */
export function compileParts(parts: unknown): CompiledParts {
  const issues: string[] = [];
  if (parts === undefined) return { css: "", issues };
  if (!isRecord(parts)) return { css: "", issues: ["parts: not an object"] };
  const styles = new Map<string, string>();
  for (const key of Object.keys(parts).slice(0, MAX_SELECTORS)) {
    const parsed = parseSelector(key);
    const style = ownProperty(parts, key);
    if (!parsed || !isRecord(style)) {
      issues.push(`parts.${safeName(key)}: ${parsed ? "not an object" : "unknown selector"}`);
      continue;
    }
    const css = compileStyle(style, key, issues);
    if (css !== "") styles.set(key, css);
  }
  if (Object.keys(parts).length > MAX_SELECTORS) issues.push("parts: too many, extra ones ignored");

  let css = "";
  for (const part of PART_NAMES) {
    for (const { suffix, state, pseudo } of VARIANTS) {
      const body = styles.get(`${part}${suffix}`);
      if (body === undefined) continue;
      css += `${selectorFor(part, state, pseudo)}{${body}}`;
    }
  }
  return { css, issues };
}

function parseSelector(
  key: string,
): { part: string; state?: StateName; pseudo?: string } | undefined {
  if (isUnsafeKey(key)) return undefined;
  const [left = "", pseudo, extra] = key.split("::");
  const [part = "", state, more] = left.split(":");
  const isPart = isOneOf(PART_NAMES, part);
  const isPseudo = pseudo === undefined || isOneOf(PSEUDO_NAMES, pseudo);
  const isShape =
    extra === undefined && more === undefined && !(pseudo !== undefined && state !== undefined);
  if (state !== undefined && !isOneOf(STATE_NAMES, state)) return undefined;
  if (!isPart || !isPseudo || !isShape) return undefined;
  return { part, ...(state !== undefined && { state }), ...(pseudo !== undefined && { pseudo }) };
}

function selectorFor(
  part: string,
  state: StateName | undefined,
  pseudo: string | undefined,
): string {
  const variants = state === undefined ? [""] : STATE_SELECTORS[state];
  const suffix = pseudo === undefined ? "" : `::${pseudo}`;
  return variants.map((variant) => `[data-part="${part}"]${variant}${suffix}`).join(",");
}

function compileStyle(style: Record<string, unknown>, selector: string, issues: string[]): string {
  let body = "";
  for (const property of Object.keys(style)) {
    if (!isOneOf(PROPERTIES, property)) {
      issues.push(`parts.${safeName(selector)}.${safeName(property)}: property not allowed`);
    }
  }
  for (const property of PROPERTIES) {
    if (!Object.hasOwn(style, property)) continue;
    const text = valueText(property, ownProperty(style, property));
    const result = text === undefined ? undefined : sanitizeValue(text, property === "fontFamily");
    const problem =
      !result || "reason" in result ? "invalid value" : valueProblem(property, result.value);
    if (problem || !result || "reason" in result) {
      issues.push(`parts.${safeName(selector)}.${property}: ${problem ?? "invalid value"}`);
      continue;
    }
    body += `${toKebab(property)}:${result.value};`;
  }
  return body;
}

// Numbers are only meaningful for a few properties; everywhere else a bare number is not valid CSS.
function valueText(property: string, value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (property === "fontWeight") return value >= 1 && value <= 1000 ? String(value) : undefined;
  if (property === "lineHeight") return value >= 0 && value <= 10 ? String(value) : undefined;
  return LENGTH_PROPERTIES.has(property) ? `${value}px` : undefined;
}

function valueProblem(property: string, value: string): string | undefined {
  const limit = Object.hasOwn(MAX_PX, property) ? MAX_PX[property] : undefined;
  if (limit !== undefined && exceeds(value, limit)) return `larger than ${limit}px`;
  if (property === "border" && lengthsExceed(value, MAX_BORDER_PX)) {
    return "border wider than 8px";
  }
  if (property.startsWith("outline")) return outlineProblem(property, value);
  if (property === "boxShadow" || property.startsWith("transition")) return effectProblem(value);
  return undefined;
}

function px(amount: string, unit: string): number {
  return Number(amount) * (unit === "px" ? 1 : 16);
}

function lengthsExceed(value: string, limitPx: number): boolean {
  return [...value.matchAll(/(\d*\.?\d+)(px|rem|em)/g)].some(
    (match) => px(match[1] ?? "0", match[2] ?? "px") > limitPx,
  );
}

function exceeds(value: string, limitPx: number): boolean {
  if (/%|calc\(|min\(|max\(|clamp\(|var\(/.test(value)) return true;
  return lengthsExceed(value, limitPx);
}

// Shadows and transitions are bounded so a part cannot paint over the page or animate for long.
function effectProblem(value: string): string | undefined {
  if (/calc\(|min\(|max\(|clamp\(/.test(value)) return "no calculations here";
  let depth = 0;
  let layers = 1;
  for (const char of value) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (char === "," && depth === 0) layers += 1;
  }
  if (layers > MAX_LAYERS) return `at most ${MAX_LAYERS} layers`;
  if (lengthsExceed(value, MAX_SHADOW_PX)) return `lengths larger than ${MAX_SHADOW_PX}px`;
  const isSlow = [...value.matchAll(/(\d*\.?\d+)(ms|s)(?![a-z])/g)].some(
    (match) => Number(match[1]) / (match[2] === "ms" ? 1000 : 1) > MAX_SECONDS,
  );
  return isSlow ? `durations longer than ${MAX_SECONDS}s` : undefined;
}

// SECURITY: the default focus ring is an outline, so merchant rules may restyle it but never remove it (WCAG 2.4.7).
// Every state is held to this bar, so a focus-visible rule always leaves the default outline in place.
// An allowlist of literal words: anything not recognised is rejected rather than checked for known tricks.
function outlineProblem(property: string, value: string): string | undefined {
  const hidden = "the focus ring cannot be hidden";
  const words = value.toLowerCase().match(/[^\s(]+(?:\([^)]*\))?/g) ?? [];
  if (property === "outlineOffset") {
    const offset = words.length === 1 ? offsetPx(words[0]) : undefined;
    return offset !== undefined && offset >= -4 && offset <= 8
      ? undefined
      : "offset must be -4px to 8px";
  }
  const seen = new Set<string>();
  for (const word of words) {
    const kind = outlineWordKind(word);
    if (kind === undefined || seen.has(kind)) return hidden;
    seen.add(kind);
    const width = WIDTH.exec(word);
    if (width && px(width[1] ?? "0", width[2] ?? "px") < MIN_OUTLINE_PX) {
      return `must be at least ${MIN_OUTLINE_PX}px`;
    }
  }
  const only = { outlineWidth: "width", outlineStyle: "style", outlineColor: "colour" }[property];
  // Without a style the shorthand is `outline-style: none`.
  const isAllowed = only === undefined ? seen.has("style") : words.length === 1 && seen.has(only);
  return isAllowed ? undefined : hidden;
}

function outlineWordKind(word: string): "width" | "style" | "colour" | undefined {
  if (WIDTH.test(word) || word === FOCUS_WIDTH_VAR) return "width";
  if (OUTLINE_STYLES.has(word)) return "style";
  return word === FOCUS_COLOUR_VAR || isVisibleColor(word) ? "colour" : undefined;
}

function offsetPx(word: string): number | undefined {
  if (word === "0") return 0;
  const match = OFFSET.exec(word);
  return match ? px(match[2] ?? "0", match[3] ?? "px") * (match[1] ? -1 : 1) : undefined;
}

function toKebab(property: string): string {
  return property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

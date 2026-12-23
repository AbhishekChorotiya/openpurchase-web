// Turns merchant token overrides (DTCG tree or flat dotted paths) into validated `--op-*` values.
import {
  isVisibleColor,
  parseLength,
  PUBLIC_TOKENS,
  referencedPaths,
  sanitizeValue,
} from "./css-value.js";
import { isRecord, ownProperty } from "@openpurchase/core/lib";
import { isUnsafeKey, safeName } from "./record-guards.js";

const MAX_TOKENS = 128;
const MAX_TREE_DEPTH = 8;
const MAX_ALIAS_DEPTH = 8;
const SEGMENT = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const VAR = String.raw`var\(--op-[a-z0-9-]+\)`;
const TYPE_PATTERNS: Readonly<Record<string, RegExp>> = {
  color: new RegExp(
    String.raw`^(#[0-9a-f]+|[a-z]+|(rgb|rgba|hsl|hsla|hwb|oklch|oklab|color|color-mix)\(.*\)|${VAR})$`,
    "i",
  ),
  dimension: new RegExp(
    String.raw`^(\d*\.?\d+(px|rem|em)|0|(calc|min|max|clamp)\(.*\)|${VAR})$`,
    "i",
  ),
  fontFamily: /^[\w\s",()-]+$/,
  fontWeight: new RegExp(String.raw`^(\d{1,4}|normal|bold|${VAR})$`, "i"),
  duration: new RegExp(String.raw`^(\d*\.?\d+(s|ms)|${VAR})$`, "i"),
  cubicBezier: new RegExp(
    String.raw`^(cubic-bezier\(.*\)|ease|ease-in|ease-out|ease-in-out|linear|${VAR})$`,
    "i",
  ),
  shadow: /^.+$/,
};
// Floors that keep the focus indicator and touch targets usable (WCAG 2.4.7 and 2.5.8).
const MIN_PX: Readonly<Record<string, number>> = {
  "border.width.focus": 2,
  "size.control.height": 24,
  "font.size.base": 12,
};
// Ceilings, so a token cannot inflate the control or the text past the frame's layout.
const MAX_PX: Readonly<Record<string, number>> = {
  "size.control.height": 64,
  "font.size.base": 24,
};
const SHADOW_PARTS = ["offsetX", "offsetY", "blur", "spread", "color"] as const;

export interface ResolvedTokens {
  /** CSS variable name to a value that is safe to emit. */
  readonly variables: ReadonlyMap<string, string>;
  readonly issues: readonly string[];
}

/** Validates `input` against the public token list; anything invalid is dropped and named in `issues`. */
export function resolveTokens(
  input: unknown,
  base: Readonly<Record<string, string>>,
): ResolvedTokens {
  const issues: string[] = [];
  const leaves = new Map<string, unknown>(Object.entries(base));
  for (const [path, leaf] of flatten(schemeTokens(input, issues), issues)) leaves.set(path, leaf);

  const accepted = new Map<string, { text: string; value: string }>();
  for (const [path, leaf] of leaves) {
    const entry = Object.hasOwn(PUBLIC_TOKENS, path) ? PUBLIC_TOKENS[path] : undefined;
    if (!entry) {
      issues.push(`tokens.${safeName(path)}: unknown token`);
      continue;
    }
    const text = partToText(leaf, entry.type);
    const result =
      text === undefined ? undefined : sanitizeValue(text, entry.type === "fontFamily");
    if (text === undefined || !result || "reason" in result) {
      issues.push(`tokens.${path}: invalid value`);
      continue;
    }
    const reason = typeProblem(path, entry.type, result.value);
    if (reason) {
      issues.push(`tokens.${path}: ${reason}`);
      continue;
    }
    accepted.set(path, { text, value: result.value });
  }

  for (const path of unresolvable(accepted)) {
    accepted.delete(path);
    issues.push(`tokens.${path}: alias cycle or too deep`);
  }
  const variables = new Map<string, string>();
  for (const [path, entry] of Object.entries(PUBLIC_TOKENS)) {
    const token = accepted.get(path);
    if (token) variables.set(entry.cssVar, token.value);
  }
  return { variables, issues };
}

// Only the light scheme exists in this release.
function schemeTokens(input: unknown, issues: string[]): unknown {
  if (!isRecord(input))
    return input === undefined ? {} : (issues.push("tokens: not an object"), {});
  const keys = Object.keys(input);
  if (keys.length === 0 || !keys.every((key) => key === "light" || key === "dark")) return input;
  if ("dark" in input) issues.push("tokens.dark: ignored, only the light scheme exists");
  return ownProperty(input, "light") ?? {};
}

function flatten(root: unknown, issues: string[]): Map<string, unknown> {
  const leaves = new Map<string, unknown>();
  const walk = (prefix: string, node: unknown, depth: number): void => {
    if (leaves.size >= MAX_TOKENS) return;
    if (!isRecord(node) || "$value" in node) {
      if (prefix === "") return;
      leaves.set(prefix, isRecord(node) ? ownProperty(node, "$value") : node);
      return;
    }
    if (depth > MAX_TREE_DEPTH) {
      issues.push(`tokens.${safeName(prefix)}: too deep`);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key.startsWith("$")) continue;
      if (isUnsafeKey(key) || !SEGMENT.test(key)) {
        issues.push(`tokens.${safeName(key)}: invalid name`);
        continue;
      }
      if (key.split(".").some(isUnsafeKey)) {
        issues.push(`tokens.${safeName(key)}: invalid name`);
        continue;
      }
      walk(prefix === "" ? key : `${prefix}.${key}`, ownProperty(node, key), depth + 1);
    }
  };
  walk("", root, 0);
  if (leaves.size >= MAX_TOKENS) issues.push("tokens: too many, extra ones ignored");
  return leaves;
}

function partToText(value: unknown, type: string): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return undefined;
    return type === "fontWeight"
      ? String(value)
      : type === "dimension" || type === "shadow"
        ? `${value}px`
        : undefined;
  }
  if (!isRecord(value)) return undefined;
  const hex = ownProperty(value, "hex");
  if (typeof hex === "string") return hex;
  if (Array.isArray(ownProperty(value, "components"))) return srgbText(value);
  const amount = ownProperty(value, "value");
  const unit = ownProperty(value, "unit");
  if (typeof amount === "number" && typeof unit === "string") {
    return Number.isFinite(amount) ? `${amount}${unit}` : undefined;
  }
  if (type === "shadow") {
    const parts = SHADOW_PARTS.map((part) => partToText(ownProperty(value, part), "shadow"));
    return parts.every((part) => part !== undefined) ? parts.join(" ") : undefined;
  }
  return undefined;
}

function srgbText(value: Record<string, unknown>): string | undefined {
  const components = ownProperty(value, "components");
  if (
    ownProperty(value, "colorSpace") !== "srgb" ||
    !Array.isArray(components) ||
    components.length !== 3
  ) {
    return undefined;
  }
  const channels = components.map((channel) =>
    typeof channel === "number" && Number.isFinite(channel)
      ? Math.min(1, Math.max(0, channel)).toFixed(4)
      : undefined,
  );
  if (channels.some((channel) => channel === undefined)) return undefined;
  const given = ownProperty(value, "alpha");
  const alpha = typeof given === "number" && Number.isFinite(given) ? given : 1;
  return `color(srgb ${channels.join(" ")} / ${Math.min(1, Math.max(0, alpha)).toFixed(4)})`;
}

function typeProblem(path: string, type: string, value: string): string | undefined {
  const pattern = Object.hasOwn(TYPE_PATTERNS, type) ? TYPE_PATTERNS[type] : undefined;
  if (pattern && !pattern.test(value)) return `not a ${type}`;
  if (type === "fontWeight" && /^\d+$/.test(value) && (Number(value) < 1 || Number(value) > 1000)) {
    return "not a fontWeight";
  }
  if (path === "color.focus.ring" && !isVisibleColor(value)) {
    return "the focus ring must be visible";
  }
  const floor = Object.hasOwn(MIN_PX, path) ? MIN_PX[path] : undefined;
  if (floor !== undefined) {
    const length = parseLength(value);
    const px = length && length.amount * (length.unit === "px" ? 1 : 16);
    if (px === undefined || px < floor) return `must be at least ${floor}px`;
    const ceiling = Object.hasOwn(MAX_PX, path) ? MAX_PX[path] : undefined;
    if (ceiling !== undefined && px > ceiling) return `must be at most ${ceiling}px`;
  }
  return undefined;
}

// Paths whose `{refs}` loop back on themselves or chain deeper than the limit.
function unresolvable(accepted: ReadonlyMap<string, { text: string }>): Set<string> {
  const bad = new Set<string>();
  const done = new Map<string, number>();
  const visit = (path: string, stack: string[]): number => {
    const known = done.get(path);
    if (known !== undefined) return known;
    const at = stack.indexOf(path);
    if (at !== -1) {
      for (const member of stack.slice(at)) bad.add(member);
      return 0;
    }
    stack.push(path);
    let depth = 1;
    for (const dependency of referencedPaths(accepted.get(path)?.text ?? "")) {
      if (accepted.has(dependency)) depth = Math.max(depth, 1 + visit(dependency, stack));
    }
    stack.pop();
    if (depth > MAX_ALIAS_DEPTH) bad.add(path);
    done.set(path, depth);
    return depth;
  };
  for (const path of accepted.keys()) visit(path, []);
  return bad;
}

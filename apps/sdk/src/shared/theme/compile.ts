// Compiles an `Appearance` into one stylesheet text plus the token values, with a list of what was dropped.
import { compileParts } from "./parts.js";
import { isRecord, ownProperty } from "@openpurchase/core/lib";
import { safeName } from "./record-guards.js";
import { resolveTokens } from "./tokens.js";

/** Declared first in every sheet so the layer order holds even if this sheet loads before the others. */
export const LAYER_ORDER = "@layer op.base,op.components,op.utilities,op.theme,op.merchant;";
const KNOWN_KEYS = new Set(["theme", "colorScheme", "tokens", "parts", "labels", "density"]);
// Compact density is a token preset; the merchant's own tokens win over it.
const COMPACT_TOKENS = { "size.control.height": "36px", "space.control.padding-block": "6px" };
// A visually hidden label still names the input for assistive technology, unlike `display: none`.
const HIDDEN_LABELS =
  '@layer op.components{[data-part="label"]{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}}';
const SAFE_SHEET = /^[\w\s#%.,()+*/"@:;{}[\]=-]*$/;

export interface CompiledTheme {
  readonly sheet: string;
  /** CSS variable name to value: the same tokens as in the sheet, for the no-constructable-stylesheet fallback. */
  readonly variables: ReadonlyMap<string, string>;
  /** Names of dropped items and the reason, never merchant values. */
  readonly issues: readonly string[];
}

// The four `*Problem` functions, one per section of `Appearance` that is an enum, say what is wrong with the merchant's
// value, if anything.

function themeProblem(theme: unknown): string | undefined {
  if (theme === "minimal" || theme === "contrast") {
    return `appearance.theme: ${theme} is not available yet, using default`;
  }
  const isValid = theme === undefined || theme === "default" || theme === "none";
  return isValid ? undefined : "appearance.theme: invalid value";
}

function colorSchemeProblem(colorScheme: unknown): string | undefined {
  if (colorScheme === "dark" || colorScheme === "system") {
    return `appearance.colorScheme: ${colorScheme} is not available yet, using light`;
  }
  const isValid = colorScheme === undefined || colorScheme === "light";
  return isValid ? undefined : "appearance.colorScheme: invalid value";
}

function labelsProblem(labels: unknown): string | undefined {
  if (labels === "floating") return "appearance.labels: floating is not available yet";
  const isValid = labels === undefined || labels === "above" || labels === "hidden";
  return isValid ? undefined : "appearance.labels: invalid value";
}

function densityProblem(density: unknown): string | undefined {
  const isValid = density === undefined || density === "comfortable" || density === "compact";
  return isValid ? undefined : "appearance.density: invalid value";
}

function sheetOf(
  variables: ReadonlyMap<string, string>,
  hasHiddenLabels: boolean,
  partsCss: string,
): string {
  let sheet = LAYER_ORDER;
  if (variables.size > 0) {
    const declarations = [...variables].map(([name, value]) => `${name}:${value};`).join("");
    sheet += `@layer op.theme{:root{${declarations}}}`;
  }
  if (hasHiddenLabels) sheet += HIDDEN_LABELS;
  if (partsCss !== "") sheet += `@layer op.merchant{${partsCss}}`;
  return sheet;
}

export function compileAppearance(input: unknown): CompiledTheme {
  const issues: string[] = [];
  const appearance = isRecord(input) ? input : {};
  if (input !== undefined && !isRecord(input)) issues.push("appearance: not an object");
  for (const key of Object.keys(appearance)) {
    if (!KNOWN_KEYS.has(key)) issues.push(`appearance.${safeName(key)}: unknown option`);
  }

  const theme = ownProperty(appearance, "theme");
  const colorScheme = ownProperty(appearance, "colorScheme");
  const labels = ownProperty(appearance, "labels");
  const density = ownProperty(appearance, "density");
  const problems = [
    themeProblem(theme),
    colorSchemeProblem(colorScheme),
    labelsProblem(labels),
    densityProblem(density),
  ];
  issues.push(...problems.filter((problem) => problem !== undefined));

  const base = density === "compact" && theme !== "none" ? COMPACT_TOKENS : {};
  const tokens = resolveTokens(ownProperty(appearance, "tokens"), base);
  const parts = compileParts(ownProperty(appearance, "parts"));
  issues.push(...tokens.issues, ...parts.issues);

  const sheet = sheetOf(tokens.variables, labels === "hidden", parts.css);
  // SECURITY: a last check on the finished text; anything outside this character set is a bug, so nothing is applied.
  if (!SAFE_SHEET.test(sheet)) {
    return {
      sheet: LAYER_ORDER,
      variables: new Map(),
      issues: [...issues, "appearance: not applied"],
    };
  }
  return { sheet, variables: tokens.variables, issues };
}

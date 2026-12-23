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
  if (theme === "minimal" || theme === "contrast") {
    issues.push(`appearance.theme: ${theme} is not available yet, using default`);
  } else if (theme !== undefined && theme !== "default" && theme !== "none") {
    issues.push("appearance.theme: invalid value");
  }
  if (colorScheme === "dark" || colorScheme === "system") {
    issues.push(`appearance.colorScheme: ${colorScheme} is not available yet, using light`);
  } else if (colorScheme !== undefined && colorScheme !== "light") {
    issues.push("appearance.colorScheme: invalid value");
  }
  if (labels === "floating") issues.push("appearance.labels: floating is not available yet");
  else if (labels !== undefined && labels !== "above" && labels !== "hidden") {
    issues.push("appearance.labels: invalid value");
  }
  if (density !== undefined && density !== "comfortable" && density !== "compact") {
    issues.push("appearance.density: invalid value");
  }

  const base = density === "compact" && theme !== "none" ? COMPACT_TOKENS : {};
  const tokens = resolveTokens(ownProperty(appearance, "tokens"), base);
  const parts = compileParts(ownProperty(appearance, "parts"));
  issues.push(...tokens.issues, ...parts.issues);

  let sheet = LAYER_ORDER;
  if (tokens.variables.size > 0) {
    const declarations = [...tokens.variables].map(([name, value]) => `${name}:${value};`).join("");
    sheet += `@layer op.theme{:root{${declarations}}}`;
  }
  if (labels === "hidden") sheet += HIDDEN_LABELS;
  if (parts.css !== "") sheet += `@layer op.merchant{${parts.css}}`;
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

// Turns one merchant-supplied CSS value into safe text, or rejects it; the only place merchant strings meet the tokenizer.
import { type CSSToken, tokenize, TokenType } from "@csstools/css-tokenizer";

import tokenList from "@openpurchase/assets/tokens.json";

import { hasForbiddenChars } from "./record-guards.js";

interface PublicToken {
  readonly type: string;
  readonly cssVar: string;
  readonly default: string;
}

/** The public tokens (dotted path to type, CSS variable and default): the single allowlist. */
export const PUBLIC_TOKENS: Readonly<Record<string, PublicToken>> = tokenList;

export type ValueResult = { readonly value: string } | { readonly reason: string };

const MAX_VALUE_LENGTH = 200;
const MAX_TOKENS = 64;
const MAX_DEPTH = 4;
const REF_PATTERN = /\{([a-z0-9-]+(?:\.[a-z0-9-]+)*)\}/g;
// A private ident stands in for each `{token.path}` while the rest is tokenized.
const REF_PLACEHOLDER = /^--op-ref-(\d+)$/;
const FUNCTIONS = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "oklch",
  "oklab",
  "color",
  "color-mix",
  "calc",
  "min",
  "max",
  "clamp",
  "cubic-bezier",
]);
const UNITS = new Set(["px", "rem", "em", "s", "ms", "deg"]);
const DELIMITERS = new Set(["/", "+", "-", "*"]);
// Everything the re-serialized value may contain; a last check that nothing slipped past the token rules.
// `1e3px` is a valid 1000px length, but later size checks read only the digits before the `e`.
const EXPONENT = /\d[eE][+-]?\d/;
const SAFE_OUTPUT = /^[\w\s#%.,()+*/"-]*$/;

/** The token paths a value references with `{token.path}`. */
export function referencedPaths(raw: string): string[] {
  return [...raw.matchAll(REF_PATTERN)].map((match) => match[1] ?? "");
}

/**
 * Validates `raw` and re-serializes it from allowlisted tokens; `{token.path}` becomes `var(--op-…)`.
 * Quoted strings are only valid when `isFontFamily` is set.
 */
export function sanitizeValue(raw: string, isFontFamily = false): ValueResult {
  // SECURITY: merchant text is never concatenated into CSS; the output is rebuilt token by token.
  if (raw.length === 0 || raw.length > MAX_VALUE_LENGTH) return { reason: "length" };
  if (hasForbiddenChars(raw) || raw.includes("\\")) return { reason: "forbidden character" };
  if (raw.includes("--op-ref-")) return { reason: "reserved name" };
  const refs: string[] = [];
  const text = raw.replace(
    REF_PATTERN,
    (matched, path: string) => `--op-ref-${refs.push(path) - 1}`,
  );
  const tokens = tokenize({ css: text }).filter((token) => token[0] !== TokenType.EOF);
  if (tokens.length > MAX_TOKENS) return { reason: "too many tokens" };
  let output = "";
  let depth = 0;
  for (const token of tokens) {
    const piece = serializeToken(token, refs, isFontFamily);
    if (piece === undefined) return { reason: `token ${token[0]}` };
    if (token[0] === TokenType.Function || token[0] === TokenType.OpenParen) depth += 1;
    if (token[0] === TokenType.CloseParen) depth -= 1;
    if (depth < 0 || depth > MAX_DEPTH) return { reason: "parentheses" };
    output += piece;
  }
  const value = output.trim();
  if (depth !== 0 || value === "" || !SAFE_OUTPUT.test(value)) return { reason: "shape" };
  return { value };
}

function serializeToken(
  token: CSSToken,
  refs: string[],
  isFontFamily: boolean,
): string | undefined {
  const text = token[1];
  switch (token[0]) {
    case TokenType.Whitespace:
      return " ";
    case TokenType.Ident: {
      const placeholder = REF_PLACEHOLDER.exec(text);
      if (!placeholder) return text.startsWith("--") ? undefined : text;
      const path = refs[Number(placeholder[1])] ?? "";
      const entry = Object.hasOwn(PUBLIC_TOKENS, path) ? PUBLIC_TOKENS[path] : undefined;
      return entry ? `var(${entry.cssVar})` : undefined;
    }
    case TokenType.Function:
      return FUNCTIONS.has(token[4].value.toLowerCase()) ? text.toLowerCase() : undefined;
    case TokenType.Number:
    case TokenType.Percentage:
      return Number.isFinite(token[4].value) && !EXPONENT.test(text) ? text : undefined;
    case TokenType.Dimension:
      return Number.isFinite(token[4].value) &&
        !EXPONENT.test(text) &&
        UNITS.has(token[4].unit.toLowerCase())
        ? text
        : undefined;
    case TokenType.Hash:
      return /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) ? text : undefined;
    case TokenType.Comma:
    case TokenType.CloseParen:
    case TokenType.OpenParen:
      return text;
    case TokenType.Delim:
      return DELIMITERS.has(text) ? text : undefined;
    case TokenType.String: {
      const inner = token[4].value;
      return isFontFamily && !/["'\\]/.test(inner) ? `"${inner}"` : undefined;
    }
    default:
      // url(), bad tokens, at-keywords, semicolons, braces, brackets, colons, comments, CDO/CDC, unicode ranges.
      return undefined;
  }
}

/** The numeric part and unit of a lone dimension such as `12px`, `1.5rem` or `0`; undefined for anything else. */
export function parseLength(value: string): { amount: number; unit: string } | undefined {
  const match = /^(\d*\.?\d+)(px|rem|em)?$/i.exec(value.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const unit = (match[2] ?? "px").toLowerCase();
  return amount === 0 || match[2] !== undefined ? { amount, unit } : undefined;
}

const NAMED_COLOURS = new Set(
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(
    " ",
  ),
);
const COMPONENT = String.raw`\d+(?:\.\d+)?%?`;
// Alpha must contain a non-zero digit, so `0`, `.0` and `0.0` fail; exponents and `none` never match.
const ALPHA = String.raw`(?=[\d.]*[1-9])\d*\.?\d+%?`;
const COLOUR_FUNCTION = new RegExp(
  String.raw`^(?:rgba?|hsla?)\(\s*(?:${COMPONENT}(?:\s*,\s*${COMPONENT}){2}(?:\s*,\s*${ALPHA})?|${COMPONENT}(?:\s+${COMPONENT}){2}(?:\s*/\s*${ALPHA})?)\s*\)$`,
);

/** True for a plain, visibly non-transparent colour; a conservative grammar that rejects everything it does not know. */
export function isVisibleColor(value: string): boolean {
  // SECURITY: an allowlist, because transparency can be spelled many ways (`0e0`, `.0`, `none`, calc()).
  const text = value.trim().toLowerCase();
  return (
    NAMED_COLOURS.has(text) ||
    /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{3}[1-9a-f]|[0-9a-f]{6}(?!00)[0-9a-f]{2})$/.test(text) ||
    COLOUR_FUNCTION.test(text)
  );
}

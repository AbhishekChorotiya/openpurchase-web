// Tests the appearance compiler end to end: layers, fallbacks with warnings, caps and what is never emitted.
import { describe, expect, it } from "vitest";

import { compileAppearance } from "./compile.js";
import { EMITTED_SELECTOR } from "./parts.fixtures.js";

// The statement every sheet starts with.
const LAYER_ORDER = "@layer op.base,op.components,op.utilities,op.theme,op.merchant;";

// Removes every `@layer name{...}` block and the order statement; anything left would be an unlayered rule.
function withoutLayers(sheet: string): string {
  let rest = sheet.replace(LAYER_ORDER, "");
  for (;;) {
    const start = rest.indexOf("@layer ");
    if (start === -1) return rest;
    let depth = 0;
    let end = start;
    for (let index = rest.indexOf("{", start); index < rest.length; index += 1) {
      if (rest[index] === "{") depth += 1;
      if (rest[index] === "}") depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
    rest = rest.slice(0, start) + rest.slice(end);
  }
}

const FULL = {
  theme: "default",
  density: "compact",
  labels: "hidden",
  tokens: { "color.action.primary": "#0a5", "font.family.base": '"Inter", system-ui' },
  parts: {
    input: { borderRadius: "2px", color: "{color.text.primary}" },
    "input:focus-visible": { outline: "3px solid {color.focus.ring}" },
    "input::placeholder": { color: "gray" },
    "error-text": { fontWeight: 600 },
  },
} as const;

describe("compileAppearance", () => {
  it("returns just the layer order for nothing", () => {
    for (const input of [undefined, {}]) {
      expect(compileAppearance(input)).toEqual({
        sheet: LAYER_ORDER,
        variables: new Map(),
        issues: [],
      });
    }
  });

  it("puts token overrides in op.theme and parts in op.merchant, and nothing outside a layer", () => {
    const { sheet, variables, issues } = compileAppearance(FULL);
    expect(issues).toEqual([]);
    expect(sheet.startsWith(LAYER_ORDER)).toBe(true);
    expect(sheet).toContain("@layer op.theme{:root{");
    expect(sheet).toContain("--op-color-action-primary:#0a5;");
    expect(sheet).toContain("@layer op.merchant{");
    expect(variables.get("--op-size-control-height")).toBe("36px");
    expect(withoutLayers(sheet)).toBe("");
  });

  it("never emits something that could fetch, import or escape", () => {
    const { sheet } = compileAppearance(FULL);
    expect(sheet).not.toMatch(
      /@font-face|@import|url\(|src|unicode-range|!important|expression|\\|<|\[value/i,
    );
    for (const rule of sheet.matchAll(/(\[data-part=[^{]+)\{/g)) {
      for (const selector of (rule[1] ?? "").split(",")) expect(selector).toMatch(EMITTED_SELECTOR);
    }
  });

  it("is idempotent for the same input", () => {
    expect(compileAppearance(FULL)).toEqual(compileAppearance(structuredClone(FULL)));
  });

  it("lets the merchant's tokens win over the density preset and none skip the preset", () => {
    const merchant = compileAppearance({
      density: "compact",
      tokens: { "size.control.height": "48px" },
    });
    expect(merchant.variables.get("--op-size-control-height")).toBe("48px");
    expect(compileAppearance({ theme: "none", density: "compact" }).variables.size).toBe(0);
  });

  it("hides labels visually without removing them", () => {
    const { sheet } = compileAppearance({ labels: "hidden" });
    expect(sheet).toContain('[data-part="label"]{position:absolute;');
    expect(sheet).not.toContain("display:none");
  });

  it.each([
    [{ theme: "minimal" }, "appearance.theme"],
    [{ theme: "contrast" }, "appearance.theme"],
    [{ theme: "neon" }, "appearance.theme"],
    [{ colorScheme: "dark" }, "appearance.colorScheme"],
    [{ colorScheme: "system" }, "appearance.colorScheme"],
    [{ labels: "floating" }, "appearance.labels"],
    [{ labels: "nope" }, "appearance.labels"],
    [{ density: "huge" }, "appearance.density"],
    [{ other: 1 }, "appearance.other"],
  ])("warns about the fallback for %j", (input, name) => {
    const { issues } = compileAppearance(input);
    expect(issues.join()).toContain(name);
  });

  it("rejects appearance that is not an object", () => {
    for (const input of ["red", 1, [], null]) {
      expect(compileAppearance(input).sheet).toBe(LAYER_ORDER);
    }
  });

  it("survives hostile and huge input without emitting any of it", () => {
    const hostile: unknown = JSON.parse(
      JSON.stringify({
        __proto__: { x: 1 },
        tokens: { __proto__: { y: 1 }, "color.action.primary": "url(https://evil.test)" },
        parts: {
          "input{}body": { color: "red" },
          input: { color: `red;}${"a".repeat(100000)}`, backgroundColor: "}".repeat(500) },
        },
      }),
    );
    const { sheet, issues } = compileAppearance(hostile);
    expect(sheet).toBe(LAYER_ORDER);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join("").length).toBeLessThan(2000);
    const probe: Record<string, unknown> = {};
    expect(probe["x"]).toBeUndefined();
  });

  it("names items in warnings without their values", () => {
    const { issues } = compileAppearance({
      tokens: { "color.action.primary": "url(https://secret.example/token)" },
      parts: { input: { color: "expression(secret)" } },
    });
    expect(issues.join()).not.toMatch(/secret/);
  });

  it("keeps a hidden focus ring out of the final sheet whatever the route", () => {
    const { sheet } = compileAppearance({
      tokens: { "color.focus.ring": "transparent", "border.width.focus": "0" },
      parts: { "input:focus-visible": { outline: "none", outlineColor: "transparent" } },
    });
    expect(sheet).toBe(LAYER_ORDER);
  });
});

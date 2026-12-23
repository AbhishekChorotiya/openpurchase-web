// Tests token normalization: input forms, the allowlist, clamps, aliases and hostile keys.
import { describe, expect, it } from "vitest";

import { resolveTokens } from "./tokens.js";

function resolveWithBase(input: unknown, base: Record<string, string> = {}) {
  return resolveTokens(input, base);
}

describe("resolveTokens", () => {
  it("accepts flat dotted paths and a DTCG tree alike", () => {
    const flat = resolveWithBase({ "color.action.primary": "#0a5" });
    const tree = resolveWithBase({
      color: { action: { primary: { $type: "color", $value: "#0a5" } } },
    });
    expect(flat.variables.get("--op-color-action-primary")).toBe("#0a5");
    expect(tree.variables).toEqual(flat.variables);
  });

  it("reads the light scheme and ignores dark with a warning", () => {
    const result = resolveWithBase({
      light: { "color.action.primary": "#0a5" },
      dark: { "color.action.primary": "#fff" },
    });
    expect(result.variables.get("--op-color-action-primary")).toBe("#0a5");
    expect(result.issues.join()).toContain("tokens.dark");
  });

  it("converts numbers and DTCG object values", () => {
    const result = resolveWithBase({
      "radius.control": 8,
      "font.weight.medium": 600,
      "color.text.link": { $value: { colorSpace: "srgb", components: [2, 0, -1] } },
      "space.unit": { $value: { value: 0.25, unit: "rem" } },
      "shadow.focus": {
        $value: {
          offsetX: 0,
          offsetY: 0,
          blur: 0,
          spread: { value: 3, unit: "px" },
          color: { hex: "#2563eb" },
        },
      },
    });
    expect(result.variables.get("--op-radius-control")).toBe("8px");
    expect(result.variables.get("--op-font-weight-medium")).toBe("600");
    expect(result.variables.get("--op-color-text-link")).toBe(
      "color(srgb 1.0000 0.0000 0.0000 / 1.0000)",
    );
    expect(result.variables.get("--op-space-unit")).toBe("0.25rem");
    expect(result.variables.get("--op-shadow-focus")).toBe("0px 0px 0px 3px #2563eb");
  });

  it("drops unknown tokens, reference tokens and wrong types", () => {
    const result = resolveWithBase({
      "color.nope": "red",
      "ref.color.blue.600": "red",
      "radius.control": "red",
      "color.text.primary": "10px",
      "font.weight.normal": 5000,
      "color.surface.default": "url(x)",
    });
    expect(result.variables.size).toBe(0);
    expect(result.issues).toHaveLength(6);
  });

  it("never reads prototype keys and does not pollute", () => {
    const hostile: unknown = JSON.parse(
      '{"__proto__":{"polluted":"1"},"constructor":{"prototype":{"x":"1"}},"color":{"__proto__":{"x":"1"}}}',
    );
    const result = resolveWithBase(hostile);
    expect(result.variables.size).toBe(0);
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it("rejects values that are not data", () => {
    expect(resolveWithBase("red").issues).toEqual(["tokens: not an object"]);
    expect(resolveWithBase([1]).issues).toEqual(["tokens: not an object"]);
    expect(resolveWithBase(undefined).issues).toEqual([]);
  });

  it("caps the number of tokens and the tree depth", () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 300; index += 1) many[`color.n${index}`] = "red";
    expect(resolveWithBase(many).issues.join()).toContain("too many");
    let deep: Record<string, unknown> = { primary: "red" };
    for (let index = 0; index < 12; index += 1) deep = { a: deep };
    expect(resolveWithBase(deep).issues.join()).toContain("too deep");
  });

  describe("clamps", () => {
    it.each([
      ["color.focus.ring", "transparent"],
      ["color.focus.ring", "rgb(0 0 0 / 0)"],
      ["color.focus.ring", "{color.surface.default}"],
      ["border.width.focus", "0"],
      ["border.width.focus", "1px"],
      ["border.width.focus", "{border.width.control}"],
      ["border.width.focus", "calc(1px + 0px)"],
      ["size.control.height", "1px"],
      ["size.control.height", "23px"],
      ["font.size.base", "11px"],
      ["font.size.base", "0.5rem"],
      ["color.focus.ring", "rgb(0 0 0 / 0e0)"],
      ["color.focus.ring", "rgb(0 0 0 / 0.0)"],
      ["color.focus.ring", "rgb(0 0 0 / none)"],
      ["color.focus.ring", "#00000000"],
      ["color.focus.ring", "currentcolor"],
      ["color.focus.ring", "rgb(0 0 0 / calc(0))"],
      ["size.control.height", "65px"],
      ["size.control.height", "5rem"],
      ["size.control.height", "1e3px"],
      ["font.size.base", "25px"],
      ["font.size.base", "1.6rem"],
      ["font.size.base", "1e2px"],
    ])("rejects %s: %s", (path, value) => {
      expect(resolveWithBase({ [path]: value }).variables.size).toBe(0);
    });

    it.each([
      ["color.focus.ring", "#e11d48"],
      ["border.width.focus", "3px"],
      ["color.focus.ring", "rgb(0 0 0 / 0.5)"],
      ["size.control.height", "24px"],
      ["size.control.height", "64px"],
      ["font.size.base", "0.75rem"],
      ["font.size.base", "24px"],
    ])("keeps %s: %s", (path, value) => {
      expect(resolveWithBase({ [path]: value }).variables.size).toBe(1);
    });
  });

  describe("aliases", () => {
    it("keeps an alias as a variable reference", () => {
      const result = resolveWithBase({ "color.action.primary": "{color.feedback.success}" });
      expect(result.variables.get("--op-color-action-primary")).toBe(
        "var(--op-color-feedback-success)",
      );
    });

    it("drops a cycle and a chain deeper than 8", () => {
      const cycle = resolveWithBase({
        "color.action.primary": "{color.action.primary-hover}",
        "color.action.primary-hover": "{color.action.primary}",
      });
      expect(cycle.variables.size).toBe(0);
      const self = resolveWithBase({ "shadow.focus": "0 0 0 3px {shadow.focus}" });
      expect(self.variables.size).toBe(0);

      const paths = [
        "color.text.primary",
        "color.text.secondary",
        "color.text.placeholder",
        "color.text.disabled",
        "color.text.on-action",
        "color.text.link",
        "color.surface.default",
        "color.surface.raised",
        "color.surface.sunken",
        "color.surface.selected",
      ];
      const chain: Record<string, string> = { [paths[9] ?? ""]: "red" };
      for (let index = 8; index >= 0; index -= 1)
        chain[paths[index] ?? ""] = `{${paths[index + 1]}}`;
      const result = resolveWithBase(chain);
      expect(result.issues.join()).toContain("too deep");
      expect(result.variables.has("--op-color-text-primary")).toBe(false);
    });
  });

  it("lets the merchant override a preset", () => {
    const result = resolveWithBase(
      { "size.control.height": "48px" },
      { "size.control.height": "36px", "space.unit": "3px" },
    );
    expect(result.variables.get("--op-size-control-height")).toBe("48px");
    expect(result.variables.get("--op-space-unit")).toBe("3px");
  });
});

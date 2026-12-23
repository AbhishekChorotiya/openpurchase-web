// Tests the parts compiler: selectors from fixed enums, the property allowlist, the focus guard and the length clamps.
import { describe, expect, it } from "vitest";

import { compileParts } from "./parts.js";
import { EMITTED_SELECTOR } from "./parts.fixtures.js";

const PARTS = [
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
];
const STATES = ["hover", "focus-visible", "active", "disabled", "invalid", "checked", "selected"];
const PSEUDOS = ["placeholder", "selection"];

function selectorsOf(css: string): string[] {
  return [...css.matchAll(/(?:^|\})([^{}]+)\{/g)].flatMap((match) => (match[1] ?? "").split(","));
}

describe("compileParts", () => {
  it("emits only selectors that match the strict pattern, for every part, state and pseudo", () => {
    const keys = PARTS.flatMap((part) => [
      part,
      ...STATES.map((state) => `${part}:${state}`),
      ...PSEUDOS.map((pseudo) => `${part}::${pseudo}`),
    ]);
    const selectors: string[] = [];
    // The compiler takes at most 64 selectors at a time.
    for (let start = 0; start < keys.length; start += 60) {
      const batch = Object.fromEntries(
        keys.slice(start, start + 60).map((key) => [key, { color: "red" }]),
      );
      const { css, issues } = compileParts(batch);
      expect(issues).toEqual([]);
      selectors.push(...selectorsOf(css));
    }
    expect(selectors.length).toBeGreaterThan(keys.length);
    for (const selector of selectors) expect(selector).toMatch(EMITTED_SELECTOR);
  });

  it("compiles states to React Aria attributes and native pseudo-classes", () => {
    const { css } = compileParts({
      "input:invalid": { borderColor: "red" },
      "tab:selected": { color: "red" },
      "checkbox:checked": { color: "red" },
      "input::placeholder": { color: "gray" },
    });
    expect(css).toContain('[data-part="input"][data-invalid]');
    expect(css).toContain('[data-part="input"][aria-invalid="true"]');
    expect(css).toContain('[data-part="input"]:invalid');
    expect(css).toContain('[data-part="tab"][aria-selected="true"]');
    expect(css).toContain('[data-part="checkbox"]:checked');
    expect(css).toContain('[data-part="input"]::placeholder');
  });

  it("emits rules in a canonical order, whatever the key order", () => {
    const firstCompiled = compileParts({
      "input:hover": { color: "red" },
      input: { color: "blue" },
      label: { color: "red" },
    });
    const secondCompiled = compileParts({
      label: { color: "red" },
      input: { color: "blue" },
      "input:hover": { color: "red" },
    });
    expect(firstCompiled.css).toBe(secondCompiled.css);
    expect(firstCompiled.css.indexOf('"input"]{')).toBeLessThan(
      firstCompiled.css.indexOf("[data-hovered]"),
    );
  });

  it("never emits an attribute selector on the value", () => {
    const { css } = compileParts({ input: { color: "red" }, "input:invalid": { color: "red" } });
    expect(css).not.toMatch(/\[value/);
  });

  it.each([
    "unknown",
    "field",
    "brand",
    "input:unknown",
    "input::before",
    "input:hover::placeholder",
    "input:hover:active",
    "input::placeholder::selection",
    "input{x}",
    'input"]{color:red}[data-part="x',
    "input,body",
    "INPUT",
    "__proto__",
    "constructor",
    "",
  ])("rejects the selector %j", (selector) => {
    const parts: unknown = JSON.parse(JSON.stringify({ [selector]: { color: "red" } }));
    const { css, issues } = compileParts(parts);
    expect(css).toBe("");
    expect(issues).toHaveLength(1);
  });

  it("converts numbers only where CSS allows them", () => {
    const { css, issues } = compileParts({
      input: { fontWeight: 600, lineHeight: 1.5, padding: 8, color: 5, fontStyle: 3 },
    });
    expect(css).toContain("font-weight:600;");
    expect(css).toContain("line-height:1.5;");
    expect(css).toContain("padding:8px;");
    expect(css).not.toContain("color");
    expect(issues).toHaveLength(2);
  });

  it("rejects non-finite numbers and out-of-range weights", () => {
    const { css } = compileParts({
      input: { fontWeight: Infinity, lineHeight: NaN, padding: -Infinity },
    });
    expect(css).toBe("");
    expect(compileParts({ input: { fontWeight: 5000 } }).css).toBe("");
  });

  it.each([
    "margin",
    "opacity",
    "width",
    "height",
    "position",
    "display",
    "transform",
    "translate",
    "content",
    "cursor",
    "pointerEvents",
    "filter",
    "zIndex",
    "appearance",
    "all",
    "src",
    "unicodeRange",
    "--custom",
    "__proto__",
  ])("drops the property %s", (property) => {
    const style: unknown = JSON.parse(JSON.stringify({ [property]: "1px", color: "red" }));
    const { css, issues } = compileParts({ input: style });
    expect(css).toBe('[data-part="input"]{color:red;}');
    expect(issues).toHaveLength(1);
  });

  it("drops values that fail the sanitizer, naming the property but not the value", () => {
    const { css, issues } = compileParts({
      input: {
        color: "url(https://evil.test/x)",
        backgroundColor: "red !important",
        borderColor: "red;x:y",
      },
    });
    expect(css).toBe("");
    expect(issues.join()).not.toContain("evil");
    expect(issues).toHaveLength(3);
  });

  it("allows token references", () => {
    const { css } = compileParts({
      "input:focus-visible": { boxShadow: "0 0 0 3px {color.focus.ring}" },
    });
    expect(css).toContain("box-shadow:0 0 0 3px var(--op-color-focus-ring);");
  });

  describe("focus guard", () => {
    it.each([
      ["outline", "none"],
      ["outline", "0"],
      ["outline", "1px solid red"],
      ["outline", "2px solid transparent"],
      ["outline", "2px solid rgba(0,0,0,0)"],
      ["outline", "2px hidden red"],
      ["outline", "thin solid red"],
      ["outline", "{border.width.control} solid red"],
      ["outlineStyle", "none"],
      ["outlineStyle", "hidden"],
      ["outlineWidth", "0"],
      ["outlineWidth", "1px"],
      ["outlineWidth", "thin"],
      ["outlineWidth", "{border.width.control}"],
      ["outlineColor", "transparent"],
      ["outlineColor", "#0000"],
      ["outlineColor", "{color.surface.default}"],
      ["outline", "2px solid rgb(0 0 0 / 0e0)"],
      ["outline", "2px solid rgb(0 0 0 / .0)"],
      ["outline", "2px solid rgb(0 0 0 / none)"],
      ["outline", "2px solid currentcolor"],
      ["outline", "1e3px solid red"],
      ["outline", "0.1e1px solid red"],
      ["outline", "calc(1px + 1px) solid red"],
      ["outline", "max(0px, 1px) solid red"],
      ["outline", "2px red"],
      ["outline", "2px groove red"],
      ["outline", "2px solid solid red"],
      ["outline", "2px solid var(--other)"],
      ["outlineWidth", "calc(2px)"],
      ["outlineWidth", "clamp(0px, 1px, 2px)"],
      ["outlineWidth", "1e0px"],
      ["outlineWidth", "-3px"],
      ["outlineStyle", "groove"],
      ["outlineStyle", "solid none"],
      ["outlineColor", "rgb(0 0 0 / 0e0)"],
      ["outlineColor", "currentcolor"],
    ])("drops %s: %s in every state", (property, value) => {
      for (const selector of [
        "input",
        "input:focus-visible",
        "input:hover",
        "container",
        "button:active",
      ]) {
        const { css, issues } = compileParts({ [selector]: { [property]: value, color: "red" } });
        expect(css).not.toContain("outline");
        expect(css).toContain("color:red;");
        expect(issues.join()).toMatch(/focus ring|at least|invalid value/);
      }
    });

    it.each([
      ["outline", "2px solid red"],
      ["outline", "3px dashed #2563eb"],
      ["outline", "solid {color.focus.ring}"],
      ["outlineWidth", "{border.width.focus}"],
      ["outlineWidth", "0.125rem"],
      ["outlineColor", "{color.focus.ring}"],
      ["outlineOffset", "0"],
      ["outlineOffset", "4px"],
      ["outlineOffset", "-4px"],
      ["outlineOffset", "8px"],
      ["outlineOffset", "0.5rem"],
      ["outlineStyle", "dashed"],
      ["outlineStyle", "auto"],
      ["outlineColor", "rgb(0 0 0 / 0.5)"],
      ["outline", "2px double rgba(10, 20, 30, 0.5)"],
    ])("keeps %s: %s", (property, value) => {
      expect(compileParts({ input: { [property]: value } }).css).toContain("outline");
    });

    it("leaves flat designs alone: box-shadow none is allowed", () => {
      expect(compileParts({ "input:focus-visible": { boxShadow: "none" } }).css).toContain(
        "box-shadow:none;",
      );
    });
  });

  it.each([
    ["outlineOffset", "9px"],
    ["outlineOffset", "-5px"],
    ["outlineOffset", "1e2px"],
    ["outlineOffset", "calc(1px)"],
    ["outlineOffset", "var(--op-space-unit)"],
    ["outlineOffset", "5"],
  ])("drops the out-of-range offset %s: %s", (property, value) => {
    expect(compileParts({ input: { [property]: value } }).css).toBe("");
  });

  describe("exponent and ceiling clamps", () => {
    it.each([
      ["padding", "1e3px"],
      ["padding", "0.1e5px"],
      ["fontSize", "1e2px"],
      ["letterSpacing", "1e1em"],
      ["borderWidth", "9px"],
      ["borderWidth", "1e2px"],
      ["border", "9px solid red"],
      ["boxShadow", "0 0 0 33px red"],
      ["boxShadow", "0 0 0 1e3px red"],
      ["boxShadow", "0 0 1px red, 0 0 1px red, 0 0 1px red, 0 0 1px red"],
      ["boxShadow", "0 0 calc(1px) red"],
      ["transition", "color 2s"],
      ["transition", "color 1001ms"],
      ["transition", "color 1e3ms"],
      ["transition", "color 1s, color 1s, color 1s, color 1s"],
      ["transitionDuration", "1.5s"],
    ])("drops %s: %s", (property, value) => {
      expect(compileParts({ input: { [property]: value } }).css).toBe("");
    });

    it.each([
      ["borderWidth", "8px"],
      ["border", "1px solid red"],
      ["boxShadow", "0 0 0 32px red"],
      ["boxShadow", "0 1px 2px red, 0 0 0 3px {color.focus.ring}"],
      ["transition", "color 1s ease"],
      ["transition", "color 200ms cubic-bezier(0.2, 0, 0, 1), opacity 0.1s"],
      ["transitionDuration", "{motion.duration.fast}"],
    ])("keeps %s: %s", (property, value) => {
      expect(compileParts({ input: { [property]: value } }).css).not.toBe("");
    });
  });

  describe("length clamps", () => {
    it.each([
      ["padding", "65px"],
      ["padding", "4.1rem"],
      ["padding", "50%"],
      ["padding", "calc(10px + 5px)"],
      ["padding", "{space.unit}"],
      ["paddingInline", "1000px"],
      ["fontSize", "49px"],
      ["fontSize", "3.1rem"],
      ["fontSize", 99],
      ["letterSpacing", "2em"],
      ["letterSpacing", "17px"],
    ])("drops %s: %s", (property, value) => {
      expect(compileParts({ input: { [property]: value } }).css).toBe("");
    });

    it.each([
      ["padding", "64px"],
      ["padding", "0 12px"],
      ["fontSize", "48px"],
      ["fontSize", "1rem"],
      ["letterSpacing", "1em"],
    ])("keeps %s: %s", (property, value) => {
      expect(compileParts({ input: { [property]: value } }).css).not.toBe("");
    });
  });

  it("caps the number of selectors and rejects non-objects", () => {
    const many: Record<string, unknown> = {};
    for (let index = 0; index < 100; index += 1) many[`input:${index}`] = { color: "red" };
    expect(compileParts(many).issues.at(-1)).toContain("too many");
    expect(compileParts("input").issues).toEqual(["parts: not an object"]);
    expect(compileParts({ input: "red" }).issues).toEqual(["parts.input: not an object"]);
    expect(compileParts(undefined)).toEqual({ css: "", issues: [] });
  });
});

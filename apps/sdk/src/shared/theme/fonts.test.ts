// @vitest-environment jsdom
// Tests font validation: allowed origins, URL shape, reserved names, duplicates and loading failures.
import { describe, expect, it, vi } from "vitest";

import { loadFonts, validateFonts } from "./fonts.js";

const ORIGINS = ["https://fonts.gstatic.com"];
const GOOD = { family: "Inter", src: "https://fonts.gstatic.com/s/inter/v1/inter.woff2" };

function check(font: unknown) {
  return validateFonts([font], ORIGINS);
}

describe("validateFonts", () => {
  it("accepts a font on an allowed origin and fills the defaults", () => {
    expect(check(GOOD).fonts).toEqual([
      { ...GOOD, weight: "400", style: "normal", display: "swap" },
    ]);
  });

  it("keeps the parsed URL, not the merchant's text", () => {
    const { fonts } = check({ ...GOOD, src: "https://FONTS.gstatic.com/a/../s/x.woff2" });
    expect(fonts[0]?.src).toBe("https://fonts.gstatic.com/s/x.woff2");
  });

  it.each([
    ["another origin", { ...GOOD, src: "https://evil.test/inter.woff2" }],
    ["a subdomain", { ...GOOD, src: "https://a.fonts.gstatic.com/x.woff2" }],
    ["http", { ...GOOD, src: "http://fonts.gstatic.com/x.woff2" }],
    ["data URL", { ...GOOD, src: "data:font/woff2;base64,AAAA" }],
    ["credentials", { ...GOOD, src: "https://u:p@fonts.gstatic.com/x.woff2" }],
    ["a query", { ...GOOD, src: "https://fonts.gstatic.com/x.woff2?a=1" }],
    ["an empty query", { ...GOOD, src: "https://fonts.gstatic.com/x.woff2?" }],
    ["a fragment", { ...GOOD, src: "https://fonts.gstatic.com/x.woff2#a" }],
    ["a quote", { ...GOOD, src: 'https://fonts.gstatic.com/x".woff2' }],
    ["a backslash", { ...GOOD, src: "https://fonts.gstatic.com/x\\.woff2" }],
    ["a space", { ...GOOD, src: "https://fonts.gstatic.com/x .woff2" }],
    ["a newline", { ...GOOD, src: "https://fonts.gstatic.com/x\n.woff2" }],
    ["a long URL", { ...GOOD, src: `https://fonts.gstatic.com/${"a".repeat(3000)}` }],
    ["a number as src", { ...GOOD, src: 5 }],
    ["a generic family", { ...GOOD, family: "sans-serif" }],
    ["a CSS-wide keyword", { ...GOOD, family: "Inherit" }],
    ["a quoted family", { ...GOOD, family: 'In"ter' }],
    ["a family list", { ...GOOD, family: "Inter, serif" }],
    ["a long family", { ...GOOD, family: "a".repeat(65) }],
    ["a bad weight", { ...GOOD, weight: "heavy" }],
    ["a huge weight", { ...GOOD, weight: "5000" }],
    ["a bad style", { ...GOOD, style: "slanted" }],
    ["a bad display", { ...GOOD, display: "never" }],
    ["unicodeRange", { ...GOOD, unicodeRange: "U+0030-0039" }],
    ["cssUrl", { cssUrl: "https://fonts.googleapis.com/css2?family=Inter" }],
    ["a string", "Inter"],
    ["null", null],
  ])("rejects %s", (name, font) => {
    const result = check(font);
    expect(result.fonts).toEqual([]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues.join()).not.toContain("evil");
  });

  it("rejects a repeated family, weight and style but not a different weight", () => {
    const result = validateFonts(
      [GOOD, { ...GOOD, family: "inter" }, { ...GOOD, weight: "700" }],
      ORIGINS,
    );
    expect(result.fonts).toHaveLength(2);
    expect(result.issues).toEqual(["fonts[1]: duplicate family, weight and style"]);
  });

  it("allows at most 8 fonts and needs a list", () => {
    const many = Array.from({ length: 12 }, (item, index) => ({
      ...GOOD,
      weight: String(100 + index),
    }));
    expect(validateFonts(many, ORIGINS).fonts).toHaveLength(8);
    expect(validateFonts("Inter", ORIGINS).issues).toEqual(["fonts: not a list"]);
    expect(validateFonts(undefined, ORIGINS)).toEqual({ fonts: [], issues: [] });
  });
});

describe("loadFonts", () => {
  it("reports a font that fails to load and keeps the others", async () => {
    const added: unknown[] = [];
    const deleted: unknown[] = [];
    const targetDocument = document.implementation.createHTMLDocument("");
    Object.defineProperty(targetDocument, "fonts", {
      value: {
        add: (face: FontFace) => added.push(face),
        delete: (face: FontFace) => deleted.push(face),
      },
    });
    vi.stubGlobal(
      "FontFace",
      class {
        readonly family: string;
        constructor(family: string) {
          this.family = family;
        }
        load() {
          return this.family === "Broken"
            ? Promise.reject(new Error("net"))
            : Promise.resolve(this);
        }
      },
    );
    const fonts = validateFonts([GOOD, { ...GOOD, family: "Broken" }], ORIGINS).fonts;
    const previous = [new FontFace("Old", "url(old.woff2)")];
    const result = await loadFonts(targetDocument, fonts, previous);
    vi.unstubAllGlobals();
    expect(deleted).toEqual(previous);
    expect(added).toHaveLength(1);
    expect(result.failed).toEqual(["fonts: Broken did not load"]);
  });
});

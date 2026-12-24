// @vitest-environment jsdom
// Tests catalog resolution, text direction and the lang and dir attributes.
import { describe, expect, it } from "vitest";

import { isLocaleTag, resolveCatalogLocale, setDocumentLocale } from "./resolve.js";

describe("resolveCatalogLocale", () => {
  it.each([
    ["ar", "ar"],
    ["ar-EG", "ar"],
    ["AR-eg", "ar"],
    ["en-GB", "en"],
    ["fr", "en"],
    [undefined, "en"],
    ["../../etc/passwd", "en"],
    ["", "en"],
  ])("maps %s to %s", (tag, expected) => {
    expect(resolveCatalogLocale(tag)).toBe(expected);
  });
});

describe("isLocaleTag", () => {
  it("accepts BCP 47 shapes and nothing else", () => {
    expect(isLocaleTag("ar-EG")).toBe(true);
    expect(isLocaleTag("zh-Hant-TW")).toBe(true);
    for (const value of ["en_US", "en-", "a", "x".repeat(40), 5, undefined, "ar\n"]) {
      expect(isLocaleTag(value)).toBe(false);
    }
  });
});

// The direction the document gets for a tag.
function directionSetFor(tag: string): string | null {
  setDocumentLocale(document, tag);
  return document.documentElement.getAttribute("dir");
}

describe("setDocumentLocale direction", () => {
  it("is right to left for Arabic and Hebrew, left to right otherwise", () => {
    expect(directionSetFor("ar")).toBe("rtl");
    expect(directionSetFor("ar-EG")).toBe("rtl");
    expect(directionSetFor("he")).toBe("rtl");
    expect(directionSetFor("en")).toBe("ltr");
    expect(directionSetFor("fr-CA")).toBe("ltr");
    expect(directionSetFor("not a tag")).toBe("ltr");
  });
});

describe("setDocumentLocale", () => {
  it("sets lang and dir as attributes", () => {
    setDocumentLocale(document, "ar-EG");
    expect(document.documentElement.getAttribute("lang")).toBe("ar-EG");
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");
    setDocumentLocale(document, "en");
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
  });
});

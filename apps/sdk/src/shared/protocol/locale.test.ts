// Tests for canonicalising requested locales and matching them to the supported ones.
import { describe, expect, it } from "vitest";

import { SUPPORTED_UI_LOCALES } from "../locales/supported-locales.js";
import { canonicalLocales, matchLocale } from "./locale.js";

describe("canonicalLocales", () => {
  it("canonicalises, skips auto and undefined, and drops invalid tags (en_US throws RangeError)", () => {
    expect(canonicalLocales(["en-us", "auto", undefined, "en_US", "", "AR-eg", "x"])).toEqual([
      "en-US",
      "ar-EG",
    ]);
  });

  it("rejects a comma list rather than reading several tags from one string", () => {
    expect(canonicalLocales(["en,ar"])).toEqual([]);
  });
});

describe("matchLocale", () => {
  it("matches the exact tag, then the language subtag, in request order", () => {
    expect(matchLocale(["fr-FR", "ar-EG", "en"], SUPPORTED_UI_LOCALES)).toEqual({
      tag: "ar-EG",
      locale: "ar",
    });
    expect(matchLocale(["en-GB"], SUPPORTED_UI_LOCALES)).toEqual({ tag: "en-GB", locale: "en" });
    expect(matchLocale(["pt-BR", "pt"], ["pt-BR", "en"])).toEqual({
      tag: "pt-BR",
      locale: "pt-BR",
    });
  });

  it("returns undefined when nothing is served", () => {
    expect(matchLocale(["fr", "de-DE"], SUPPORTED_UI_LOCALES)).toBeUndefined();
    expect(matchLocale([], SUPPORTED_UI_LOCALES)).toBeUndefined();
  });

  it("never matches by prefix of a longer language (arc is not ar)", () => {
    expect(matchLocale(["arc"], SUPPORTED_UI_LOCALES)).toBeUndefined();
  });
});

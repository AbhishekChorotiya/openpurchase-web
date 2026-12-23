// @vitest-environment jsdom
// Pins the override validation: forbidden character boundaries, each validity condition, and the issue strings.
import { afterEach, describe, expect, it } from "vitest";

import { configureLocale, message } from "./intl.js";

afterEach(async () => {
  await configureLocale(document, {});
});

async function overrideWith(text: unknown): Promise<{ isApplied: boolean; issues: string[] }> {
  const issues = await configureLocale(document, {
    localeOverrides: { en: { "card.cvc.label": text } },
  });
  return { isApplied: message("card.cvc.label") !== "Security code", issues };
}

describe("forbidden characters", () => {
  const cases: readonly [number, boolean][] = [
    [0x1f, true],
    [0x20, false],
    [0x7e, false],
    [0x7f, true],
    [0x80, false],
    [0x200a, false],
    [0x200b, true],
    [0x200f, true],
    [0x2010, false],
    [0x2027, false],
    [0x2028, true],
    [0x202e, true],
    [0x202f, false],
    [0x2065, false],
    [0x2066, true],
    [0x2069, true],
    [0x206a, false],
    [0xfefe, false],
    [0xfeff, true],
  ];
  it.each(cases)("code point %i forbidden=%s", async (code, isForbidden) => {
    const { isApplied } = await overrideWith(`a${String.fromCharCode(code)}b`);
    expect(isApplied).toBe(!isForbidden);
  });
});

describe("override text validity", () => {
  it("rejects a non-string, an empty text and one over 256 characters; accepts 256", async () => {
    expect((await overrideWith(5)).isApplied).toBe(false);
    expect((await overrideWith("")).isApplied).toBe(false);
    expect((await overrideWith("y".repeat(257))).isApplied).toBe(false);
    expect((await overrideWith("y".repeat(256))).isApplied).toBe(true);
  });
});

describe("override issues", () => {
  it("names the rejected entries", async () => {
    const issues = await configureLocale(document, {
      localeOverrides: {
        en: { "no.such/key!": "x", "card.cvc.label": "" },
        "not a tag": {},
        fr: null,
      },
    });
    expect(issues).toEqual([
      "localeOverrides.en: unknown key no.such?key?",
      "localeOverrides.en: invalid text for card.cvc.label",
      "localeOverrides: invalid locale entry",
      "localeOverrides: invalid locale entry",
    ]);
  });

  it("limits tags to 8 and keys to 64", async () => {
    const tags: Record<string, unknown> = {};
    for (const name of ["aa", "bb", "cc", "dd", "ee", "ff", "gg", "hh", "ii"]) tags[name] = {};
    expect(await configureLocale(document, { localeOverrides: tags })).toEqual([]);
    const keys: Record<string, string> = {};
    for (let index = 0; index < 70; index += 1) keys[`k${index}`] = "x";
    const issues = await configureLocale(document, { localeOverrides: { en: keys } });
    expect(issues).toHaveLength(64);
  });

  it("substitutes only declared placeholders", async () => {
    await configureLocale(document, {
      localeOverrides: { en: { "card.cvc.label": "{foo} {bar}" } },
    });
    expect(message("card.cvc.label", { foo: "1" })).toBe("{foo} {bar}");
  });
});

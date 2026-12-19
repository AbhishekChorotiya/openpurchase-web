// Tests for the loader's structural gate on appearance, fonts, locale and overrides.
import { isRecord } from "@openpurchase/core/lib";
import { IntegrationError } from "@openpurchase/core/public";
import { describe, expect, it, vi } from "vitest";

import { parsePresentation } from "./parse-presentation.js";

// An object with `count` distinct keys, all holding `value`.
const keyed = (count: number, value: unknown): Record<string, unknown> =>
  Object.fromEntries([...Array(count).keys()].map((index) => [`k${index}`, value]));

function failure(options: unknown): { code: string; message: string } {
  try {
    parsePresentation(options, "elements.update()");
  } catch (error) {
    if (error instanceof IntegrationError) return error;
    throw error;
  }
  throw new Error("expected parsePresentation to throw");
}

describe("parsePresentation", () => {
  it("returns a plain copy of valid options and drops undefined values", () => {
    const input = {
      appearance: { tokens: { "color.action.primary": "#0a5" }, density: undefined },
      fonts: [{ family: "Inter", src: "https://fonts.example/inter.woff2" }],
      locale: "ar-EG",
      localeOverrides: { en: { "card.number.label": "PAN" } },
    };
    const result = parsePresentation(input, "x");
    expect(result).toEqual({
      appearance: { tokens: { "color.action.primary": "#0a5" } },
      fonts: input.fonts,
      locale: "ar-EG",
      localeOverrides: input.localeOverrides,
    });
    expect(result.appearance).not.toBe(input.appearance);
  });

  it("accepts an empty object and empty values, which reset a key", () => {
    expect(parsePresentation({}, "x")).toEqual({});
    expect(parsePresentation({ appearance: {}, fonts: [], localeOverrides: {} }, "x")).toEqual({
      appearance: {},
      fonts: [],
      localeOverrides: {},
    });
  });

  it.each([
    ["a non-object", "x"],
    ["null", null],
    ["an array", []],
    ["an unknown key", { apearance: {} }],
    ["an inherited-name key", { toString: {} }],
    ["a non-object appearance", { appearance: "dark" }],
    ["an array appearance", { appearance: [] }],
    ["fonts that is not an array", { fonts: {} }],
    ["a non-object font", { fonts: ["Inter"] }],
    ["more than 8 fonts", { fonts: Array.from({ length: 9 }, () => ({ family: "A" })) }],
    ["a one-char locale", { locale: "x" }],
    ["a 36-char locale", { locale: "a".repeat(36) }],
    ["a non-string locale", { locale: 5 }],
    ["overrides with a non-string value", { localeOverrides: { en: { k: 1 } } }],
    ["an override over 256 chars", { localeOverrides: { en: { k: "a".repeat(257) } } }],
    ["a one-char override tag", { localeOverrides: { e: { k: "a" } } }],
    ["more than 8 override tags", { localeOverrides: keyed(9, {}) }],
    [
      "more than 64 override keys",
      {
        localeOverrides: {
          en: keyed(65, "v"),
        },
      },
    ],
  ])("rejects %s with invalid_option", (name, options) => {
    expect(failure(options).code).toBe("invalid_option");
  });

  it("names the source and the option in the message", () => {
    expect(failure({ locale: "x" }).message).toBe("elements.update(): invalid option `locale`.");
  });

  describe("plain data only", () => {
    it("rejects a getter without invoking it", () => {
      const getter = vi.fn(() => ({}));
      const appearance = {};
      Object.defineProperty(appearance, "parts", { enumerable: true, get: getter });
      expect(failure({ appearance }).code).toBe("invalid_option");
      expect(getter).not.toHaveBeenCalled();
    });

    it("rejects toJSON-bearing class instances and other non-plain values", () => {
      class Themed {
        toJSON(): object {
          return {};
        }
      }
      for (const appearance of [new Themed(), new Map(), new Date(), () => 1]) {
        expect(failure({ appearance }).code).toBe("invalid_option");
      }
      expect(failure({ appearance: { tokens: { size: Number.NaN } } }).code).toBe("invalid_option");
      expect(failure({ appearance: { tokens: { size: Infinity } } }).code).toBe("invalid_option");
      expect(failure({ appearance: { tokens: { size: 1n } } }).code).toBe("invalid_option");
    });

    it("rejects a Proxy anywhere in the tree", () => {
      const proxy = new Proxy({ density: "compact" }, {});
      expect(failure({ appearance: proxy }).code).toBe("invalid_option");
      expect(failure({ appearance: { parts: { input: proxy } } }).code).toBe("invalid_option");
    });

    it.each(["__proto__", "constructor", "prototype"])("rejects the key %s at any depth", (key) => {
      const polluted: unknown = JSON.parse(`{"${key}": {"x": 1}}`);
      expect(failure({ appearance: polluted }).code).toBe("invalid_option");
      expect(failure({ appearance: { tokens: polluted } }).code).toBe("invalid_option");
    });

    it("accepts null-prototype objects", () => {
      const bare: unknown = Object.create(null);
      if (!isRecord(bare)) throw new Error("expected an object");
      const tokens = Object.assign(bare, { "color.focus.ring": "#00f" });
      expect(parsePresentation({ appearance: { tokens } }, "x")).toEqual({
        appearance: { tokens: { "color.focus.ring": "#00f" } },
      });
    });

    it("rejects a cycle (by depth) and an over-nested tree", () => {
      const cyclic: Record<string, unknown> = {};
      cyclic["self"] = cyclic;
      expect(failure({ appearance: cyclic }).code).toBe("invalid_option");
      let deep: unknown = "x";
      for (let level = 0; level < 12; level += 1) deep = { a: deep };
      expect(failure({ appearance: deep }).code).toBe("invalid_option");
    });

    it("rejects a tree with too many nodes", () => {
      const tokens = keyed(4001, 1);
      expect(failure({ appearance: { tokens } }).code).toBe("invalid_option");
    });
  });

  describe("arrays", () => {
    it("rejects a huge sparse array before iterating it", () => {
      const fonts = new Array<unknown>(2 ** 31);
      expect(failure({ fonts }).code).toBe("invalid_option");
    });

    it("rejects holes and accessors without invoking them", () => {
      const getter = vi.fn(() => ({}));
      const withGetter: unknown[] = [];
      Object.defineProperty(withGetter, 0, { enumerable: true, get: getter });
      expect(failure({ fonts: withGetter }).code).toBe("invalid_option");
      expect(getter).not.toHaveBeenCalled();
      const withHole: unknown[] = [];
      withHole[0] = { family: "A" };
      withHole[2] = { family: "B" };
      expect(failure({ fonts: withHole }).code).toBe("invalid_option");
    });

    it("still copies a plain array", () => {
      const fonts = [{ family: "Inter", src: "https://fonts.example/a.woff2" }];
      expect(parsePresentation({ fonts }, "x").fonts).toEqual(fonts);
    });
  });

  describe("size cap", () => {
    it("counts UTF-8 bytes, not characters", () => {
      // 9000 three-byte characters: 9000 UTF-16 units but 27000 bytes, plus the JSON around them.
      const wide = { appearance: { tokens: { note: "€".repeat(9000) } } };
      expect(failure(wide).message).toContain("24 KB");
      const narrow = { appearance: { tokens: { note: "a".repeat(8000) } } };
      expect(() => parsePresentation(narrow, "x")).not.toThrow();
    });

    it("counts appearance, fonts and overrides together", () => {
      const tokens = (size: number) => ({ tokens: { note: "a".repeat(size) } });
      const font = (size: number) => [{ family: "a".repeat(size) }];
      expect(() => parsePresentation({ appearance: tokens(20_000) }, "x")).not.toThrow();
      expect(() => parsePresentation({ fonts: font(20_000) }, "x")).not.toThrow();
      expect(failure({ appearance: tokens(20_000), fonts: font(20_000) }).message).toContain(
        "24 KB",
      );
    });
  });
});

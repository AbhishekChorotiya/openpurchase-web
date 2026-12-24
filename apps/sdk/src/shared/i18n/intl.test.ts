// @vitest-environment jsdom
// Tests message lookup, locale switching with English fallback, direction, and the override rules.
import { createIntl } from "@formatjs/intl";
import ar from "@openpurchase/assets/locales/ar.json";
import en from "@openpurchase/assets/locales/en.json";
import { afterEach, describe, expect, it } from "vitest";

import { configureLocale, message } from "./intl.js";

afterEach(async () => {
  await configureLocale(document, {});
});

// The catalogs hold parsed messages (precompiled-catalogs.js), so a catalog's text is what formatting it gives.
const arabic = (id: keyof typeof ar): string =>
  createIntl({ locale: "ar", messages: ar }).formatMessage({ id });

describe("catalogs", () => {
  it("have the same keys, valid ICU, and no empty text", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const [locale, messages] of [
      ["en", en],
      ["ar", ar],
    ] as const) {
      const intl = createIntl({
        locale,
        messages,
        onError: (error) => {
          throw error;
        },
      });
      for (const [id, text] of Object.entries(messages)) {
        expect(text.length).toBeGreaterThan(0);
        expect(() => intl.formatMessage({ id })).not.toThrow();
      }
    }
  });
});

describe("message", () => {
  it("returns the English text for a key", () => {
    expect(message("card.number.label")).toBe("Card number");
  });

  it("has a text for every split-field error", () => {
    expect(message("error.cvc_required")).toBe("Enter the security code.");
    expect(message("error.field_required")).toBe("Enter the name on the card.");
    expect(message("error.field_invalid")).toBe("Enter a valid name.");
  });
});

describe("configureLocale", () => {
  it("switches to Arabic, sets lang and a right-to-left dir, and notifies", async () => {
    const issues = await configureLocale(document, { locale: "ar-EG" });
    expect(issues).toEqual([]);
    expect(message("card.number.label")).toBe(arabic("card.number.label"));
    expect(message("card.number.label")).not.toBe("Card number");
    expect(document.documentElement.getAttribute("lang")).toBe("ar-EG");
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");
  });

  it("falls back to English for an unsupported or invalid locale", async () => {
    for (const locale of ["fr", "en_US", 5, undefined, "../ar"]) {
      await configureLocale(document, { locale });
      expect(message("card.number.label")).toBe("Card number");
    }
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
  });
});

describe("overrides", () => {
  it("replaces a message for the requested tag, then the catalog locale, then the language", async () => {
    await configureLocale(document, {
      locale: "ar-EG",
      localeOverrides: {
        "ar-EG": { "card.cvc.label": "exact" },
        ar: { "card.cvc.label": "language", "card.expiry.label": "language" },
        en: { "card.number.label": "other locale" },
      },
    });
    expect(message("card.cvc.label")).toBe("exact");
    expect(message("card.expiry.label")).toBe("language");
    expect(message("card.number.label")).toBe(arabic("card.number.label"));
  });

  it("renders a text literally, never as ICU", async () => {
    await configureLocale(document, {
      localeOverrides: {
        en: { "card.cvc.label": "{n, plural, one {a} other {b}} <b>x</b> {name}" },
      },
    });
    expect(message("card.cvc.label")).toBe("{n, plural, one {a} other {b}} <b>x</b> {name}");
  });

  it("drops unknown keys, long texts, control characters and non-objects, naming them", async () => {
    const issues = await configureLocale(document, {
      localeOverrides: {
        en: {
          "no.such.key": "x",
          "card.cvc.label": "y".repeat(300),
          "card.expiry.label": "a‮b",
          "card.number.label": "Number",
        },
        "not a tag": { "card.cvc.label": "z" },
      },
    });
    expect(message("card.number.label")).toBe("Number");
    expect(message("card.cvc.label")).toBe("Security code");
    expect(message("card.expiry.label")).toBe("Expiry date");
    expect(issues).toHaveLength(4);
    expect((await configureLocale(document, { localeOverrides: "x" })).join()).toContain(
      "not an object",
    );
  });

  it("ignores prototype keys", async () => {
    const overrides: unknown = JSON.parse('{"en":{"__proto__":"x","constructor":"y"}}');
    const issues = await configureLocale(document, { localeOverrides: overrides });
    expect(issues.length).toBeGreaterThan(0);
    expect(message("card.cvc.label")).toBe("Security code");
  });
});

// @vitest-environment jsdom
// Tests that an override substitutes only the placeholders its message declares, using a catalog that has arguments.
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as Catalogs from "./catalogs.js";

// The real keys carry no placeholders, so the mock gives two of them text that does, parsed as the catalogs are: an element of
// type 0 is literal text, one of type 1 an argument.
const literal = (value: string) => ({ type: 0, value });
const nameArgument = { type: 1, value: "name" };

vi.mock("./catalogs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Catalogs>();
  return {
    ...actual,
    en: {
      ...actual.en,
      "card.number.label": [literal("Hello "), nameArgument],
      "card.expiry.label": [literal("Plain")],
    },
    loadCatalog: () =>
      Promise.resolve({
        ...actual.en,
        "card.number.label": [literal("Bonjour "), nameArgument],
        "card.expiry.label": [literal("Simple")],
      }),
  };
});

const { configureLocale, message } = await import("./intl.js");

afterEach(async () => {
  await configureLocale(document, {});
});

describe("override arguments", () => {
  it("fills the declared placeholder and leaves any other literal", async () => {
    await configureLocale(document, {
      localeOverrides: {
        en: { "card.number.label": "Welcome {name} {other}", "card.expiry.label": "No {name}" },
      },
    });
    expect(message("card.number.label", { name: "Ada", other: "x" })).toBe("Welcome Ada {other}");
    expect(message("card.expiry.label", { name: "Ada" })).toBe("No {name}");
  });

  it("formats the catalog text with its arguments", async () => {
    await configureLocale(document, {});
    expect(message("card.number.label", { name: "Ada" })).toBe("Bonjour Ada");
  });
});

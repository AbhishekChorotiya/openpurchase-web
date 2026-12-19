// @vitest-environment jsdom
// Tests that an override substitutes only the placeholders its message declares, using a catalog that has arguments.
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as Catalogs from "./catalogs.js";

// The real keys carry no placeholders, so the mock gives two of them text that does.
vi.mock("./catalogs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Catalogs>();
  return {
    ...actual,
    en: { ...actual.en, "card.number.label": "Hello {name}", "card.expiry.label": "Plain" },
    loadCatalog: () =>
      Promise.resolve({
        ...actual.en,
        "card.number.label": "Bonjour {name}",
        "card.expiry.label": "Simple",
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

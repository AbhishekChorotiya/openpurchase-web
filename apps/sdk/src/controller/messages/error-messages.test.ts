// Tests for the controller's per-locale error message selection.
import { typedKeys } from "@openpurchase/core/lib";
import { ERROR_MESSAGES_EN } from "@openpurchase/core/session";
import { describe, expect, it } from "vitest";

import ar from "@openpurchase/assets/locales/ar.errors.json";
import en from "@openpurchase/assets/locales/en.errors.json";

import { createErrorMessages } from "./error-messages.js";

describe("createErrorMessages", () => {
  it("serves English for en and any unsupported or invalid locale", () => {
    for (const locale of ["en", "en-GB", "fr-FR", "xx_YY", ""]) {
      expect(createErrorMessages(locale)("card_number_incomplete")).toBe(en.card_number_incomplete);
    }
  });

  it("serves Arabic for ar and its regional tags", () => {
    for (const locale of ["ar", "ar-EG", "AR-sa"]) {
      expect(createErrorMessages(locale)("card_number_incomplete")).toBe(ar.card_number_incomplete);
    }
    expect(ar.card_number_incomplete).not.toBe(en.card_number_incomplete);
  });

  it("has a non-empty message for every error code in every locale", () => {
    for (const locale of ["en", "ar"]) {
      const messages = createErrorMessages(locale);
      for (const code of typedKeys(ERROR_MESSAGES_EN))
        expect(messages(code).length).toBeGreaterThan(0);
    }
  });
});

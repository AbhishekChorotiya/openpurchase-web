// Tests for the controller's per-locale form texts.
import ar from "@openpurchase/assets/locales/ar.forms.json";
import en from "@openpurchase/assets/locales/en.forms.json";
import { describe, expect, it } from "vitest";

import { createFormLabels } from "./form-labels.js";

describe("createFormLabels", () => {
  it("serves English for en and any unsupported or invalid locale", () => {
    for (const locale of ["en", "en-GB", "fr-FR", "xx_YY", ""]) {
      const labels = createFormLabels(locale);
      expect(labels.label("billing.address.city", "x")).toBe(en["billing.address.city"]);
      expect(labels.error("field_required")).toBe(en["form.error.field_required"]);
    }
  });

  it("serves Arabic for ar and its regional tags", () => {
    for (const locale of ["ar", "ar-EG", "AR-sa"]) {
      const labels = createFormLabels(locale);
      expect(labels.label("billing.address.city", "x")).toBe(ar["billing.address.city"]);
      expect(labels.error("field_invalid")).toBe(ar["form.error.field_invalid"]);
    }
  });

  it("falls back to the config text for an id the catalog lacks, and keeps placeholders", () => {
    const labels = createFormLabels("en");
    expect(labels.label("billing.custom", "Custom")).toBe("Custom");
    expect(labels.placeholder("billing.address.city", "Springfield")).toBe("Springfield");
  });

  it('words the second address line\'s placeholder without "(optional)", since a rendered field is required', () => {
    expect(createFormLabels("en").placeholder("billing.address.line2", "Apt (optional)")).toBe(
      en["billing.address.line2.placeholder"],
    );
    expect(createFormLabels("ar").placeholder("shipping.address.line2", "x")).toBe(
      ar["shipping.address.line2.placeholder"],
    );
  });

  it("names countries in the locale and sorts them by it", () => {
    expect(createFormLabels("en").option("country", "DE")).toBe("Germany");
    expect(createFormLabels("ar").option("country", "DE")).not.toBe("Germany");
    expect(createFormLabels("en").option("state", "CA")).toBeUndefined();
    expect(createFormLabels("en").compare("Austria", "Brazil")).toBeLessThan(0);
  });

  it("throws for a malformed country code, which the localizer absorbs", () => {
    expect(() => createFormLabels("en").option("country", "not a code")).toThrow(RangeError);
  });
});

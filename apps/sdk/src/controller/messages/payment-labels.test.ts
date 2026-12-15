import ar from "@openpurchase/assets/locales/ar.payment.json";
import en from "@openpurchase/assets/locales/en.payment.json";
import { describe, expect, it } from "vitest";

import { createSheetLabels } from "./payment-labels.js";

describe("createSheetLabels", () => {
  it("serves the session locale from the catalogs and falls back to English", () => {
    expect(createSheetLabels("ar").total).toBe(ar["payment.wallet.sheet.total"]);
    expect(createSheetLabels("ar-EG").tax).toBe(ar["payment.wallet.sheet.tax"]);
    expect(createSheetLabels("ar").unknown).toBe(ar["payment.wallet.sheet.unknown"]);
    expect(createSheetLabels("fr").shipping).toBe(en["payment.wallet.sheet.shipping"]);
  });
});

import { describe, expect, it } from "vitest";

import { createSheetLabels } from "./sheet-labels.js";

describe("createSheetLabels", () => {
  it("serves the session locale and falls back to English", () => {
    expect(createSheetLabels("ar").total).not.toBe("Total");
    expect(createSheetLabels("fr").total).toBe("Total");
  });
});

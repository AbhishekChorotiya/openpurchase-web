// Tests for the iframe titles: the address element has its own, and an unsupported locale gets English.
import { describe, expect, it } from "vitest";

import { frameTitle } from "./frame-titles.js";

describe("frameTitle", () => {
  it("names the address frame in English and Arabic", () => {
    expect(frameTitle("en", "address")).toBe("Billing address");
    expect(frameTitle("ar", "address")).toBe("عنوان الفوترة");
    expect(frameTitle("de", "address")).toBe("Billing address");
  });
});

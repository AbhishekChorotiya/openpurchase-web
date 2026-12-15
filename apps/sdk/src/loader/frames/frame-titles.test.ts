// Tests for the iframe titles: the address and payment elements have their own, and an unsupported locale gets English.
import { describe, expect, it } from "vitest";

import { frameTitle } from "./frame-titles.js";

describe("frameTitle", () => {
  it("names the address frame in English and Arabic", () => {
    expect(frameTitle("en", "address")).toBe("Billing address");
    expect(frameTitle("ar", "address")).toBe("عنوان الفوترة");
    expect(frameTitle("de", "address")).toBe("Billing address");
  });

  it("names the payment frame in English and Arabic", () => {
    expect(frameTitle("en", "payment")).toBe("Payment methods");
    expect(frameTitle("ar", "payment")).toBe("طرق الدفع");
    expect(frameTitle("de", "payment")).toBe("Payment methods");
  });

  it("names the express checkout element in English and Arabic", () => {
    expect(frameTitle("en", "expressCheckout")).toBe("Express checkout");
    expect(frameTitle("ar", "expressCheckout")).toBe("الدفع السريع");
    expect(frameTitle("de", "expressCheckout")).toBe("Express checkout");
  });
});

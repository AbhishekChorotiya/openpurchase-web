// Tests for what the page reads from Google's `google.payments.api`.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { isStyleViolation, readGoogleApi } from "./google-api.js";

afterEach(() => {
  Reflect.deleteProperty(window, "google");
});

describe("readGoogleApi", () => {
  it("is undefined until pay.js defined a payments client", () => {
    expect(readGoogleApi(window)).toBeUndefined();
    Reflect.set(window, "google", { payments: {} });
    expect(readGoogleApi(window)).toBeUndefined();
    Reflect.set(window, "google", { payments: { api: { PaymentsClient: "no" } } });
    expect(readGoogleApi(window)).toBeUndefined();
  });

  it("is the API once it has a payments client", () => {
    const api = { PaymentsClient: vi.fn() };
    Reflect.set(window, "google", { payments: { api } });
    expect(readGoogleApi(window)).toBe(api);
  });
});

describe("isStyleViolation", () => {
  it("is true for a style-src directive only", () => {
    const violation = (directive: string) =>
      Object.assign(new Event("x"), { effectiveDirective: directive });
    expect(isStyleViolation(violation("style-src-elem"))).toBe(true);
    expect(isStyleViolation(violation("style-src"))).toBe(true);
    expect(isStyleViolation(violation("img-src"))).toBe(false);
    expect(isStyleViolation(new Event("x"))).toBe(false);
  });
});

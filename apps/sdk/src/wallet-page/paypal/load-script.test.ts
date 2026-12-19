// Tests for loading PayPal's core script: the one pinned URL and the API it defines (the loader's own behavior is in load-vendor-script.test.ts).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadPaypal } from "./load-script.js";
import { PAYPAL_SDK_URL } from "./paypal-api.js";

afterEach(() => {
  document.head.replaceChildren();
  Reflect.deleteProperty(window, "paypal");
});

describe("loadPaypal", () => {
  it("adds one script for the pinned URL and resolves with PayPal's API once it ran", async () => {
    const loading = loadPaypal(window, { signal: new AbortController().signal });
    const [script] = document.head.querySelectorAll("script");
    expect(script?.src).toBe(PAYPAL_SDK_URL);
    Reflect.set(window, "paypal", {
      createInstance: vi.fn(),
      isBrowserSupportedByPayPal: vi.fn(),
    });
    script?.onload?.(new Event("load"));
    expect(await loading).toBeDefined();
  });
});

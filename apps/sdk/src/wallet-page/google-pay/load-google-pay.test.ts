// Tests for loading pay.js: the one URL and the API it defines (the loader's own behavior is in load-vendor-script.test.ts).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadGooglePay } from "./load-google-pay.js";

afterEach(() => {
  document.head.replaceChildren();
  Reflect.deleteProperty(window, "google");
});

describe("loadGooglePay", () => {
  it("adds one script for pay.js and resolves with Google's API once it ran", async () => {
    const loading = loadGooglePay(window, { signal: new AbortController().signal });
    const [script] = document.head.querySelectorAll("script");
    expect(script?.src).toBe("https://pay.google.com/gp/p/js/pay.js");
    Reflect.set(window, "google", { payments: { api: { PaymentsClient: vi.fn() } } });
    script?.onload?.(new Event("load"));
    expect(await loading).toBeDefined();
  });
});

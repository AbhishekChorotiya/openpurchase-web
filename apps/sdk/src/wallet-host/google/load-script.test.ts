// Tests for loading pay.js: the one URL, the nonce, the timeout, the abort and Trusted Types.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadGooglePay } from "./load-script.js";

afterEach(() => {
  document.head.replaceChildren();
  Reflect.deleteProperty(window, "google");
  Reflect.deleteProperty(window, "trustedTypes");
  vi.useRealTimers();
});

const scripts = () => document.head.querySelectorAll("script");
const run = () => ({ signal: new AbortController().signal });

describe("loadGooglePay", () => {
  it("adds one script for the allowlisted URL with the nonce and resolves with Google's API once it ran", async () => {
    const loading = loadGooglePay(window, { nonce: "n1", ...run() });
    const [script] = scripts();
    expect(script?.src).toBe("https://pay.google.com/gp/p/js/pay.js");
    expect(script?.nonce).toBe("n1");
    Reflect.set(window, "google", { payments: { api: { PaymentsClient: vi.fn() } } });
    script?.onload?.(new Event("load"));
    expect(await loading).toBeDefined();
  });

  it("uses an API that is already there instead of loading a second copy", async () => {
    Reflect.set(window, "google", { payments: { api: { PaymentsClient: vi.fn() } } });
    expect(await loadGooglePay(window, { nonce: undefined, ...run() })).toBeDefined();
    expect(scripts()).toHaveLength(0);
  });

  it("gives up and removes the script on a load error, a timeout and an abort", async () => {
    const failed = loadGooglePay(window, { nonce: undefined, ...run() });
    scripts()[0]?.onerror?.(new Event("error"));
    expect(await failed).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = loadGooglePay(window, { nonce: undefined, ...run() });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await slow).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    const controller = new AbortController();
    const aborted = loadGooglePay(window, { nonce: undefined, signal: controller.signal });
    controller.abort();
    expect(await aborted).toBeUndefined();
    expect(scripts()).toHaveLength(0);
  });

  it("loads through a Trusted Types policy, and reports a blocked policy as a failure", async () => {
    const blocked = {
      createPolicy: () => {
        throw new TypeError("policy not allowed");
      },
    };
    Reflect.set(window, "trustedTypes", blocked);
    expect(await loadGooglePay(window, { nonce: undefined, ...run() })).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    const createScriptURL = vi.fn((url: string) => url);
    const createPolicy = vi.fn(() => ({ createScriptURL }));
    Reflect.set(window, "trustedTypes", { createPolicy });
    void loadGooglePay(window, { nonce: undefined, ...run() });
    expect(createScriptURL).toHaveBeenCalledWith("https://pay.google.com/gp/p/js/pay.js");
    expect(scripts()).toHaveLength(1);
    // The policy is made once per window.
    void loadGooglePay(window, { nonce: undefined, ...run() });
    expect(createPolicy).toHaveBeenCalledOnce();
  });
});

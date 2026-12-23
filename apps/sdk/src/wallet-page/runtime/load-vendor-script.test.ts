// Tests for the shared vendor script loader: the one URL, the timeout, the abort, Trusted Types and a second mount.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createScriptLoader } from "./load-vendor-script.js";

const URL_OF_VENDOR = "https://vendor.example/sdk.js";
const read = (pageWindow: Window): object | undefined => {
  const api: unknown = Reflect.get(pageWindow, "vendorApi");
  return typeof api === "object" && api !== null ? api : undefined;
};

afterEach(() => {
  document.head.replaceChildren();
  Reflect.deleteProperty(window, "vendorApi");
  Reflect.deleteProperty(window, "trustedTypes");
  vi.useRealTimers();
});

const scripts = () => document.head.querySelectorAll("script");
const run = () => ({ signal: new AbortController().signal });

describe("createScriptLoader", () => {
  it("adds one script for its URL and resolves with what the script defined once it ran", async () => {
    const load = createScriptLoader(URL_OF_VENDOR, read);
    const loading = load(window, run());
    const [script] = scripts();
    expect(script?.src).toBe(URL_OF_VENDOR);
    Reflect.set(window, "vendorApi", {});
    script?.onload?.(new Event("load"));
    expect(await loading).toBeDefined();
  });

  it("uses an API that is already there instead of loading a second copy, as a remount finds it", async () => {
    const load = createScriptLoader(URL_OF_VENDOR, read);
    Reflect.set(window, "vendorApi", {});
    expect(await load(window, run())).toBeDefined();
    expect(await load(window, run())).toBeDefined();
    expect(scripts()).toHaveLength(0);
  });

  it("gives up and removes the script on a load error, a timeout and an abort", async () => {
    const load = createScriptLoader(URL_OF_VENDOR, read);
    const failed = load(window, run());
    scripts()[0]?.onerror?.(new Event("error"));
    expect(await failed).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = load(window, run());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await slow).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    const controller = new AbortController();
    const aborted = load(window, { signal: controller.signal });
    controller.abort();
    expect(await aborted).toBeUndefined();
    expect(scripts()).toHaveLength(0);
  });

  it("loads through a Trusted Types policy that allows its URL only, and reports a blocked policy as a failure", async () => {
    const load = createScriptLoader(URL_OF_VENDOR, read);
    Reflect.set(window, "trustedTypes", {
      createPolicy: () => {
        throw new TypeError("policy not allowed");
      },
    });
    expect(await load(window, run())).toBeUndefined();
    expect(scripts()).toHaveLength(0);

    const createScriptURL = vi.fn((url: string) => url);
    const createPolicy = vi.fn(
      (...[, rules]: [string, { createScriptURL(url: string): string }]) => ({
        createScriptURL: (url: string) => {
          createScriptURL(url);
          return rules.createScriptURL(url);
        },
      }),
    );
    Reflect.set(window, "trustedTypes", { createPolicy });
    void load(window, run());
    expect(createPolicy).toHaveBeenCalledWith("openpurchase", expect.anything());
    expect(createScriptURL).toHaveBeenCalledWith(URL_OF_VENDOR);
    expect(scripts()).toHaveLength(1);
    // The policy is made once per window, whatever the number of loads.
    void load(window, run());
    expect(createPolicy).toHaveBeenCalledOnce();
    // Its rule lets no other URL through.
    const rules = createPolicy.mock.calls[0]?.[1];
    expect(() => rules?.createScriptURL("https://other.example/x.js")).toThrow(TypeError);
  });
});

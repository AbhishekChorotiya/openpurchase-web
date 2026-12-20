// Tests for loadOpenPurchase: SSR, option validation, script URL/attributes, loading, memoization.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OpenPurchase, OpFactory } from "@openpurchase/core/public";

import { SDK_SCRIPT_CROSS_ORIGIN } from "./load-open-purchase.js";

const fakeOpenPurchase = (): OpenPurchase => ({
  version: "1.2.3",
  initPaymentSession: vi.fn(),
  initPaymentMethodSession: vi.fn(),
  retrievePayment: vi.fn(),
});

const publishableKey = `pk_snd_${"a".repeat(32)}`;
const integrationError = { name: "IntegrationError", code: "invalid_option" };

class FakeScript {
  src = "";
  async = false;
  crossOrigin: string | null = null;
  integrity = "";
  nonce = "";
  isRemoved = false;
  private readonly listeners = new Map<string, () => void>();

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }

  remove(): void {
    this.isRemoved = true;
  }

  fire(type: "load" | "error"): void {
    this.listeners.get(type)?.();
  }
}

interface FakeDom {
  readonly appended: FakeScript[];
  readonly window: { OpenPurchase?: OpFactory };
}

function installDom(): FakeDom {
  const appended: FakeScript[] = [];
  const fakeWindow: { OpenPurchase?: OpFactory } = {};
  vi.stubGlobal("document", {
    createElement: () => new FakeScript(),
    head: {
      append: (script: FakeScript) => {
        appended.push(script);
      },
    },
  });
  vi.stubGlobal("window", fakeWindow);
  return { appended, window: fakeWindow };
}

function appendedScript(dom: FakeDom, index = 0): FakeScript {
  const script = dom.appended[index];
  if (script === undefined) throw new Error(`no script appended at index ${index}`);
  return script;
}

async function freshLoadOpenPurchase() {
  vi.resetModules();
  const { loadOpenPurchase } = await import("./load-open-purchase.js");
  return loadOpenPurchase;
}

const settle = (): Promise<void> =>
  new Promise((resolveSettled) => {
    setTimeout(resolveSettled);
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getSdkScriptUrl", () => {
  it("returns the URL loadOpenPurchase loads, without a DOM", async () => {
    const { getSdkScriptUrl } = await import("./load-open-purchase.js");
    expect(getSdkScriptUrl()).toBe(`${__OP_DEFAULT_SDK_ORIGIN__}/v1/openpurchase.js`);
    expect(getSdkScriptUrl({ version: "1.2.3", origin: "https://cdn.example.com/x" })).toBe(
      "https://cdn.example.com/v1.2.3/openpurchase.js",
    );
    expect(getSdkScriptUrl({ origin: "http://localhost:4000" })).toBe(
      "http://localhost:4000/v1/openpurchase.js",
    );
  });

  it("rejects invalid options", async () => {
    const { getSdkScriptUrl } = await import("./load-open-purchase.js");
    expect(() => getSdkScriptUrl({ version: "latest" })).toThrow(
      expect.objectContaining(integrationError),
    );
    expect(() => getSdkScriptUrl({ integrity: "sha384-abc" })).toThrow(
      expect.objectContaining(integrationError),
    );
    expect(() => getSdkScriptUrl({ origin: "http://cdn.example.com" })).toThrow(
      expect.objectContaining(integrationError),
    );
    expect(() => getSdkScriptUrl({ origin: "nope" })).toThrow(
      expect.objectContaining(integrationError),
    );
  });
});

describe("loadOpenPurchase", () => {
  it("resolves to null without a DOM (SSR)", async () => {
    const loadOpenPurchase = await freshLoadOpenPurchase();
    await expect(loadOpenPurchase(publishableKey)).resolves.toBeNull();
  });

  describe("option validation", () => {
    it("rejects a version that is not exact", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      installDom();
      for (const version of ["1", "v1.2.3", "latest"]) {
        await expect(
          loadOpenPurchase(publishableKey, { script: { version } }),
        ).rejects.toMatchObject(integrationError);
      }
    });

    it("rejects integrity without a pinned version", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      installDom();
      await expect(
        loadOpenPurchase(publishableKey, { script: { integrity: "sha384-abc" } }),
      ).rejects.toMatchObject(integrationError);
    });

    it("rejects a script.origin that is not a URL", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      installDom();
      await expect(
        loadOpenPurchase(publishableKey, { script: { origin: "not a url" } }),
      ).rejects.toMatchObject(integrationError);
    });

    it("rejects an http script.origin that is not localhost", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      installDom();
      await expect(
        loadOpenPurchase(publishableKey, { script: { origin: "http://example.com" } }),
      ).rejects.toMatchObject(integrationError);
    });

    it("accepts an http localhost script.origin", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      void loadOpenPurchase(publishableKey, { script: { origin: "http://localhost:9050" } });
      await settle();
      expect(appendedScript(dom).src).toBe("http://localhost:9050/v1/openpurchase.js");
    });
  });

  describe("script URL and attributes", () => {
    it("loads the evergreen v1 from the default origin", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      void loadOpenPurchase(publishableKey);
      await settle();
      const script = appendedScript(dom);
      expect(script.src).toBe(`${__OP_DEFAULT_SDK_ORIGIN__}/v1/openpurchase.js`);
      expect(script.async).toBe(true);
      expect(script.crossOrigin).toBe(SDK_SCRIPT_CROSS_ORIGIN);
      expect(script.integrity).toBe("");
    });

    it("pins an exact version and sets integrity and nonce", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      void loadOpenPurchase(publishableKey, {
        script: { version: "1.2.3", integrity: "sha384-abc", nonce: "nonce-1" },
      });
      await settle();
      const script = appendedScript(dom);
      expect(script.src).toBe(`${__OP_DEFAULT_SDK_ORIGIN__}/v1.2.3/openpurchase.js`);
      expect(script.integrity).toBe("sha384-abc");
      expect(script.nonce).toBe("nonce-1");
    });

    it("uses only the origin of script.origin", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      void loadOpenPurchase(publishableKey, {
        script: { origin: "https://cdn.example.com/some/path" },
      });
      await settle();
      expect(appendedScript(dom).src).toBe("https://cdn.example.com/v1/openpurchase.js");
    });
  });

  describe("script loading", () => {
    it("resolves with the factory's instance and strips loader-only options", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const instance = fakeOpenPurchase();
      const factory = vi.fn<OpFactory>(() => instance);
      const promise = loadOpenPurchase(publishableKey, {
        script: { version: "1.2.3", origin: "https://cdn.example.com" },
        locale: "en",
        apiBaseUrl: "https://api.example.com",
      });
      await settle();
      dom.window.OpenPurchase = factory;
      appendedScript(dom).fire("load");
      await expect(promise).resolves.toBe(instance);
      expect(factory).toHaveBeenCalledTimes(1);
      expect(factory).toHaveBeenCalledWith(publishableKey, {
        locale: "en",
        apiBaseUrl: "https://api.example.com",
      });
    });

    it("rejects when the script does not define window.OpenPurchase", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const promise = loadOpenPurchase(publishableKey);
      await settle();
      appendedScript(dom).fire("load");
      await expect(promise).rejects.toThrow("did not define window.OpenPurchase");
    });

    it("rejects on a script error and removes the element", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const promise = loadOpenPurchase(publishableKey);
      await settle();
      const script = appendedScript(dom);
      script.fire("error");
      await expect(promise).rejects.toThrow("Failed to load");
      expect(script.isRemoved).toBe(true);
    });
  });

  describe("memoization", () => {
    it("returns the same promise for the same key and loads one script", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const first = loadOpenPurchase(publishableKey, { script: { version: "1.2.3" } });
      const second = loadOpenPurchase(publishableKey, { script: { version: "1.2.3" } });
      expect(second).toBe(first);
      await settle();
      expect(dom.appended).toHaveLength(1);
      dom.window.OpenPurchase = vi.fn<OpFactory>(() => fakeOpenPurchase());
      appendedScript(dom).fire("load");
      await expect(first).resolves.not.toBeNull();
    });

    it("creates one instance per publishable key from a single script", async () => {
      const otherKey = `pk_snd_${"b".repeat(32)}`;
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const factory = vi.fn<OpFactory>(() => fakeOpenPurchase());
      const first = loadOpenPurchase(publishableKey);
      const second = loadOpenPurchase(otherKey);
      expect(second).not.toBe(first);
      await settle();
      expect(dom.appended).toHaveLength(1);
      dom.window.OpenPurchase = factory;
      appendedScript(dom).fire("load");
      await Promise.all([first, second]);
      expect(factory).toHaveBeenCalledTimes(2);
      expect(factory).toHaveBeenCalledWith(publishableKey, {});
      expect(factory).toHaveBeenCalledWith(otherKey, {});
    });

    it("retries with a fresh script after a failure", async () => {
      const loadOpenPurchase = await freshLoadOpenPurchase();
      const dom = installDom();
      const first = loadOpenPurchase(publishableKey);
      await settle();
      appendedScript(dom).fire("error");
      await expect(first).rejects.toThrow("Failed to load");
      await settle();

      const second = loadOpenPurchase(publishableKey);
      expect(second).not.toBe(first);
      await settle();
      expect(dom.appended).toHaveLength(2);
      dom.window.OpenPurchase = vi.fn<OpFactory>(() => fakeOpenPurchase());
      appendedScript(dom, 1).fire("load");
      await expect(second).resolves.not.toBeNull();
    });
  });
});

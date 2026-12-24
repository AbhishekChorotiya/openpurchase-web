// Tests for the PayPal runtime of the wallet page against a fake `window.paypal` (SDK v6).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../../shared/protocol/host-wallet-links.js";
import { createWalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import { createPaypalWalletLink } from "../../shared/protocol/messages/wallet/paypal-wallet.js";
import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallets/wallet-pages.js";
import { mountPaypal } from "./mount-paypal.js";
import type { PaypalApi } from "./paypal-api.js";

type PaypalInstance = Awaited<ReturnType<PaypalApi["createInstance"]>>;
type PaypalCallbacks = Parameters<PaypalInstance["createPayPalOneTimePaymentSession"]>[0];

const sheet = {
  id: "sheet_1",
  wallet: "paypal",
  environment: "TEST",
  clientId: "CLIENT_ID_SANDBOX_1",
  currency: "USD",
  failed: "Failed text",
  unknown: "Unknown text",
} as const;
// No option: PayPal is shown by default.
const SHOWN = {} as const;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(window, "paypal");
  document.head.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Fake {
  isSupported: boolean;
  isEligible: boolean;
  isEligibilityRejected: boolean;
  supportChecks: number;
  instanceCalls: object[];
  eligibilityCalls: object[];
  sessions: PaypalCallbacks[];
  // What `start` was given, and whether the click was still being dispatched.
  starts: { options: object; order: Promise<{ orderId: string }>; inHandler: boolean }[];
  // What `start` returns for the next call.
  start: () => Promise<unknown>;
}

function installFakePaypal(): Fake {
  const fake: Fake = {
    isSupported: true,
    isEligible: true,
    isEligibilityRejected: false,
    supportChecks: 0,
    instanceCalls: [],
    eligibilityCalls: [],
    sessions: [],
    starts: [],
    start: () => new Promise(() => undefined),
  };
  Reflect.set(window, "paypal", {
    isBrowserSupportedByPayPal: () => {
      fake.supportChecks += 1;
      return fake.isSupported;
    },
    createInstance(instanceOptions: object) {
      fake.instanceCalls.push(instanceOptions);
      return Promise.resolve({
        findEligibleMethods(request: object) {
          fake.eligibilityCalls.push(request);
          return fake.isEligibilityRejected
            ? Promise.reject(new Error("no client id"))
            : Promise.resolve({
                isEligible: (method: string) => fake.isEligible && method === "paypal",
              });
        },
        createPayPalOneTimePaymentSession(callbacks: PaypalCallbacks) {
          fake.sessions.push(callbacks);
          return {
            start(options: object, order: Promise<{ orderId: string }>) {
              fake.starts.push({ options, order, inHandler: isDispatching });
              return fake.start();
            },
          };
        },
      });
    },
  });
  // The click event is being dispatched while a listener of the page runs.
  let isDispatching = false;
  document.addEventListener(
    "click",
    () => {
      isDispatching = true;
      queueMicrotask(() => {
        isDispatching = false;
      });
    },
    { capture: true },
  );
  return fake;
}

function mount() {
  const wrapper = document.body.appendChild(document.createElement("div"));
  const controllerChannel = new MessageChannel();
  const hostChannel = new MessageChannel();
  const controller = createWalletSiblingLink(controllerChannel.port1);
  const loader = createHostWalletLink(hostChannel.port1);
  const events: string[] = [];
  const heights: number[] = [];
  const ready: unknown[] = [];
  controller.on("wallet.enabled", ({ wallets }) => {
    events.push(`enabled ${wallets.join()}`);
  });
  controller.on("wallet.ready", ({ wallets }) => {
    ready.push(wallets);
  });
  // The sheet each click and cancel names: the controller binds them to it.
  const sheetIds: string[] = [];
  controller.on("wallet.click", ({ sheetId }) => {
    events.push("click");
    sheetIds.push(`click ${sheetId}`);
  });
  controller.on("wallet.cancel", ({ reason, sheetId }) => {
    events.push(`cancel ${reason}`);
    sheetIds.push(`cancel ${sheetId}`);
  });
  controller.on("wallet.failed", ({ reason }) => {
    events.push(`failed ${reason}`);
  });
  loader.on("element.resize", ({ height }) => {
    heights.push(height);
  });
  const controllerEnd = createPaypalWalletLink(controllerChannel.port2);
  const walletEnd = createWalletPageHostLink(hostChannel.port2);
  const paypal = mountPaypal({
    pageWindow: window,
    wrapper,
    controller: controllerEnd,
    host: walletEnd,
    locale: "en-GB",
  });
  const mounted = {
    destroy() {
      paypal.destroy();
      controllerEnd.close();
      walletEnd.close();
      wrapper.remove();
    },
  };
  cleanups.push(() => {
    mounted.destroy();
    controller.close();
    loader.close();
  });
  const button = () => document.querySelector<HTMLElement>("paypal-button");
  return { controller, loader, events, sheetIds, heights, ready, mounted, button };
}

// The page is shown PayPal and has the sheet: the button is up.
async function shown(options: object = SHOWN) {
  const page = mount();
  page.loader.emit("element.options", options);
  page.controller.emit("wallet.sheet", sheet);
  await vi.waitFor(() => {
    expect(page.button()).not.toBeNull();
  });
  return page;
}

describe("the PayPal runtime", () => {
  let fake: Fake;
  beforeEach(() => {
    fake = installFakePaypal();
    // jsdom has no matchMedia; a regular browser tab is not a standalone web app.
    Reflect.set(window, "matchMedia", () => ({ matches: false }));
  });

  it("hides PayPal when the merchant hides it: nothing is asked of the controller or PayPal", async () => {
    const { loader, controller, events, ready, heights } = mount();
    loader.emit("element.options", { wallets: { paypal: "hide" } });
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    expect(events).toEqual(["enabled "]);
    expect(heights).toEqual([0]);
    controller.emit("wallet.sheet", sheet);
    expect(fake.instanceCalls).toEqual([]);
  });

  it("hides PayPal in a browser the gate names: nothing is asked of PayPal", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15",
    );
    const { loader, controller, events, ready } = mount();
    loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    await vi.waitFor(() => {
      expect(events).toEqual(["enabled ", "failed browser"]);
    });
    controller.emit("wallet.sheet", sheet);
    expect(fake.instanceCalls).toEqual([]);
  });

  it("hides PayPal when the page is a standalone web app", async () => {
    Reflect.set(window, "matchMedia", (query: string) => ({
      matches: query === "(display-mode: standalone)",
    }));
    const { loader, ready, events } = mount();
    loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    await vi.waitFor(() => {
      expect(events).toEqual(["enabled ", "failed browser"]);
    });
  });

  it("shows no button when PayPal was not ready within the answer limit, even if it is ready later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { loader, controller, ready, button, events } = mount();
    loader.emit("element.options", {});
    await vi.advanceTimersByTimeAsync(WALLET_ANSWER_LIMIT_MS);
    expect(ready).toEqual([[]]);
    controller.emit("wallet.sheet", sheet);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ready).toEqual([[]]);
    expect(events.filter((event) => event.startsWith("failed"))).toEqual(["failed timeout"]);
    expect(button()).toBeNull();
    expect(fake.instanceCalls).toEqual([]);
  });

  it("asks the controller to prepare PayPal once shown, and shows nothing until it sends a sheet", async () => {
    const { loader, events, ready } = mount();
    loader.emit("element.options", SHOWN);
    await vi.waitFor(() => {
      expect(events).toEqual(["enabled paypal"]);
    });
    expect(ready).toEqual([]);
  });

  it("starts PayPal with the sheet's client id and currency, and shows its button at the merchant's height and type", async () => {
    const { ready, heights, button } = await shown({
      ...SHOWN,
      buttons: { height: 48, type: "buy", theme: "dark" },
    });
    expect(fake.instanceCalls).toEqual([
      { clientId: "CLIENT_ID_SANDBOX_1", components: ["paypal-payments"] },
    ]);
    expect(fake.eligibilityCalls).toEqual([{ currencyCode: "USD" }]);
    expect(ready).toEqual([["paypal"]]);
    expect(heights).toEqual([48]);
    expect(button()?.getAttribute("type")).toBe("buy");
    expect(button()?.style.height).toBe("48px");
  });

  it("has no type attribute for the plain button, and never injects a style", async () => {
    const { button } = await shown();
    expect(button()?.hasAttribute("type")).toBe(false);
    expect(document.querySelector("style")).toBeNull();
  });

  it.each([
    ["the browser is unsupported", { isSupported: false }, "browser"],
    ["PayPal says the customer is not eligible", { isEligible: false }, "not_eligible"],
    ["the eligibility check is rejected", { isEligibilityRejected: true }, "init"],
  ])("reports no wallet when %s, counted once", async (...[, arrangement, reason]) => {
    Object.assign(fake, arrangement);
    const { controller, loader, ready, button, events } = mount();
    loader.emit("element.options", SHOWN);
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    expect(button()).toBeNull();
    // A later sheet fails again and adds no second count.
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    await vi.waitFor(() => {
      expect(fake.supportChecks).toBe(2);
    });
    expect(events.filter((event) => event.startsWith("failed"))).toEqual([`failed ${reason}`]);
  });

  it("is unavailable when the controller's build environment is not this page's", async () => {
    const { controller, loader, ready, events } = mount();
    loader.emit("element.options", SHOWN);
    controller.emit("wallet.sheet", { ...sheet, environment: "PRODUCTION" });
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    expect(events).toContain("failed init");
    expect(fake.instanceCalls).toEqual([]);
  });

  it("reports unavailable when the controller says so, and a later sheet brings the button back", async () => {
    const { controller, ready, button } = await shown();
    controller.emit("wallet.unavailable", { wallet: "paypal" });
    await vi.waitFor(() => {
      expect(ready).toEqual([["paypal"], []]);
    });
    expect(button()).toBeNull();
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    await vi.waitFor(() => {
      expect(ready).toEqual([["paypal"], [], ["paypal"]]);
    });
  });

  describe("a click", () => {
    it("starts the popup inside the click handler with the order as a promise, and asks the controller for it", async () => {
      const { controller, button } = await shown();
      const asked = vi.fn();
      controller.handle("wallet.order", (payload) => {
        asked(payload.sheetId);
        return { orderId: "ORDER_ID_1" };
      });
      button()?.click();
      // Synchronous: before the click event finished isDispatching, and before the controller could answer.
      expect(fake.starts).toHaveLength(1);
      expect(fake.starts[0]?.inHandler).toBe(true);
      expect(fake.starts[0]?.options).toEqual({ presentationMode: "auto" });
      expect(await fake.starts[0]?.order).toEqual({ orderId: "ORDER_ID_1" });
      expect(asked).toHaveBeenCalledWith("sheet_1");
    });

    it("ignores a second click while the first popup is open", async () => {
      const { controller, button } = await shown();
      const asked = vi.fn();
      controller.handle("wallet.order", () => {
        asked();
        return new Promise(() => undefined);
      });
      button()?.click();
      button()?.click();
      expect(fake.starts).toHaveLength(1);
      await vi.waitFor(() => {
        expect(asked).toHaveBeenCalledOnce();
      });
    });

    it("opens nothing and reports not_ready when the sheet is gone", async () => {
      const { controller, events, button } = await shown();
      const old = button();
      controller.emit("wallet.stale", { wallet: "paypal" });
      // The page holds no sheet once its messages are through; the button it removed still has its listener.
      controller.emit("wallet.unavailable", { wallet: "paypal" });
      await vi.waitFor(() => {
        expect(button()).toBeNull();
      });
      old?.click();
      await vi.waitFor(() => {
        expect(events).toContain("failed not_ready");
      });
      expect(fake.starts).toEqual([]);
    });

    it("cancels with an error, once, when the controller refuses the order, and frees the button", async () => {
      const { controller, events, button } = await shown();
      controller.handle("wallet.order", () => ({}));
      button()?.click();
      await expect(fake.starts[0]?.order).rejects.toThrow();
      await vi.waitFor(() => {
        expect(events.filter((event) => event.startsWith("cancel"))).toEqual(["cancel error"]);
      });
      expect(button()?.closest("[inert]")).toBeNull();
      // PayPal reports its own error for the same click: still one cancel.
      fake.sessions[0]?.onError(new Error("order failed"));
      await Promise.resolve();
      expect(events.filter((event) => event.startsWith("cancel"))).toEqual(["cancel error"]);
    });

    it("cancels with an error when the popup cannot be started", async () => {
      const { controller, events, button } = await shown();
      controller.handle("wallet.order", () => new Promise(() => undefined));
      fake.start = () => Promise.reject(new Error("popup blocked"));
      button()?.click();
      await vi.waitFor(() => {
        expect(events).toContain("cancel error");
      });
      fake.start = () => {
        throw new Error("no session");
      };
      button()?.click();
      await vi.waitFor(() => {
        expect(events.filter((event) => event === "cancel error")).toHaveLength(2);
      });
    });

    it("asks for an order again after a cancelled popup", async () => {
      const { controller, events, sheetIds, button } = await shown();
      const asked = vi.fn();
      controller.handle("wallet.order", () => {
        asked();
        return { orderId: "ORDER_ID_1" };
      });
      button()?.click();
      fake.sessions[0]?.onCancel();
      await vi.waitFor(() => {
        expect(events).toContain("cancel user");
      });
      // The order request is the click; the cancel names the sheet the order was asked for.
      expect(sheetIds).toEqual(["cancel sheet_1"]);
      button()?.click();
      expect(fake.starts).toHaveLength(2);
      await vi.waitFor(() => {
        expect(asked).toHaveBeenCalledTimes(2);
      });
    });

    it("backstops an order the controller never answers", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { controller, events, button } = await shown();
      controller.handle("wallet.order", () => new Promise(() => undefined));
      button()?.click();
      await vi.advanceTimersByTimeAsync(25_000);
      await vi.waitFor(() => {
        expect(events).toContain("cancel error");
      });
    });
  });

  describe("PayPal's callbacks", () => {
    it("maps a cancel to cancel user, and a closed window or an error to the right reason, never its text", async () => {
      const { controller, events, button } = await shown();
      controller.handle("wallet.order", () => new Promise(() => undefined));
      const click = async (end: (callbacks: PaypalCallbacks) => void, expected: string[]) => {
        button()?.click();
        const [callbacks] = fake.sessions;
        if (callbacks === undefined) throw new Error("no session");
        end(callbacks);
        await vi.waitFor(() => {
          expect(events.filter((event) => event.startsWith("cancel"))).toEqual(expected);
        });
        events.length = 0;
      };
      await click(
        (callbacks) => {
          callbacks.onCancel();
        },
        ["cancel user"],
      );
      await click(
        (callbacks) => {
          callbacks.onError(new Error("Window is closed, can not determine type"));
        },
        ["cancel user"],
      );
      await click(
        (callbacks) => {
          callbacks.onError(new Error("PII sentinel"));
        },
        ["cancel error"],
      );
      expect(JSON.stringify(events)).not.toContain("sentinel");
    });

    it("sends the controller the order id alone, with the sheet the click opened, and frees the button on the reply", async () => {
      const { controller, button } = await shown();
      const seen = vi.fn();
      controller.handle("wallet.order", () => ({ orderId: "ORDER_ID_1" }));
      controller.handle("wallet.authorize", (payload) => {
        seen(payload);
        return { isOk: true };
      });
      button()?.click();
      // A newer sheet arrives while the customer is in PayPal's popup.
      controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
      fake.sessions[0]?.onApprove({ orderId: "ORDER_ID_1", payerId: "PAYER_SENTINEL" });
      await vi.waitFor(() => {
        expect(seen).toHaveBeenCalledOnce();
      });
      expect(seen.mock.calls[0]?.[0]).toEqual({
        wallet: "paypal",
        sheetId: "sheet_1",
        authorization: { orderId: "ORDER_ID_1" },
      });
      expect(JSON.stringify(seen.mock.calls)).not.toContain("SENTINEL");
      // An ok answer may be a manual hold's: the button stays off until `wallet.released`.
      await Promise.resolve();
      button()?.click();
      expect(fake.starts).toHaveLength(1);
      controller.emit("wallet.released", {});
      await vi.waitFor(() => {
        button()?.click();
        expect(fake.starts).toHaveLength(2);
      });
    });

    it("frees the button when the controller answers that the payment failed", async () => {
      const { controller, button } = await shown();
      controller.handle("wallet.order", () => ({ orderId: "ORDER_ID_1" }));
      controller.handle("wallet.authorize", () => ({ isOk: false }));
      button()?.click();
      fake.sessions[0]?.onApprove({ orderId: "ORDER_ID_1" });
      await vi.waitFor(() => {
        button()?.click();
        expect(fake.starts).toHaveLength(2);
      });
    });

    it("does not report a cancel or an error that follows an approval: the payment goes on", async () => {
      const { controller, events, button } = await shown();
      controller.handle("wallet.order", () => ({ orderId: "ORDER_ID_1" }));
      controller.handle("wallet.authorize", () => new Promise(() => undefined));
      button()?.click();
      fake.sessions[0]?.onApprove({ orderId: "ORDER_ID_1" });
      fake.sessions[0]?.onCancel();
      fake.sessions[0]?.onError(new Error("late"));
      await Promise.resolve();
      expect(events.filter((event) => event.startsWith("cancel"))).toEqual([]);
    });

    it("refuses an approval that is not an order id, without asking the controller", async () => {
      const { controller, events, button } = await shown();
      const handler = vi.fn(() => ({ isOk: true }));
      controller.handle("wallet.order", () => ({ orderId: "ORDER_ID_1" }));
      controller.handle("wallet.authorize", handler);
      button()?.click();
      fake.sessions[0]?.onApprove({ orderId: "not an id!" });
      await vi.waitFor(() => {
        expect(events).toContain("cancel error");
      });
      expect(handler).not.toHaveBeenCalled();
    });

    it("answers nothing when no click is open", async () => {
      const { controller, events } = await shown();
      const handler = vi.fn(() => ({ isOk: true }));
      controller.handle("wallet.authorize", handler);
      fake.sessions[0]?.onApprove({ orderId: "ORDER_ID_1" });
      fake.sessions[0]?.onCancel();
      await Promise.resolve();
      expect(handler).not.toHaveBeenCalled();
      expect(events.filter((event) => event.startsWith("cancel"))).toEqual([]);
    });

    it("keeps the button off until the controller's reply, and frees it when a held approval is released", async () => {
      const { controller, button } = await shown();
      controller.handle("wallet.order", () => ({ orderId: "ORDER_ID_1" }));
      controller.handle("wallet.authorize", () => new Promise(() => undefined));
      button()?.click();
      fake.sessions[0]?.onApprove({ orderId: "ORDER_ID_1" });
      button()?.click();
      expect(fake.starts).toHaveLength(1);
      controller.emit("wallet.released", {});
      await vi.waitFor(() => {
        button()?.click();
        expect(fake.starts).toHaveLength(2);
      });
    });
  });

  describe("the vendor script", () => {
    it("reports script when it does not load, once, and never tries again", async () => {
      Reflect.deleteProperty(window, "paypal");
      const { controller, loader, events, ready } = mount();
      loader.emit("element.options", SHOWN);
      controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(document.head.querySelector("script")).not.toBeNull();
      });
      document.head.querySelector("script")?.onerror?.(new Event("error"));
      await vi.waitFor(() => {
        expect(ready).toEqual([[]]);
      });
      expect(events.filter((event) => event.startsWith("failed"))).toEqual(["failed script"]);
      controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
      await Promise.resolve();
      expect(document.head.querySelectorAll("script")).toHaveLength(0);
    });

    it("loads PayPal's pinned URL once: a second mount on the same window finds the API there", async () => {
      Reflect.deleteProperty(window, "paypal");
      const first = mount();
      first.loader.emit("element.options", SHOWN);
      first.controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(document.head.querySelectorAll("script")).toHaveLength(1);
      });
      expect(document.head.querySelector("script")?.src).toMatch(
        /^https:\/\/www\.sandbox\.paypal\.com\/web-sdk\/v\d+\.\d+\.\d+\/core$/,
      );
      installFakePaypal();
      document.head.querySelector("script")?.onload?.(new Event("load"));
      await vi.waitFor(() => {
        expect(first.button()).not.toBeNull();
      });
      first.mounted.destroy();
      const second = mount();
      second.loader.emit("element.options", SHOWN);
      second.controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(second.button()).not.toBeNull();
      });
      expect(document.head.querySelectorAll("script")).toHaveLength(1);
    });

    it("reports policy once and hides the button when a Trusted Types violation says PayPal's policy is not allowed", async () => {
      const { events, ready, heights, button, controller } = await shown();
      const violation = (effectiveDirective: string) =>
        Object.assign(new Event("securitypolicyviolation", { bubbles: true }), {
          effectiveDirective,
        });
      button()?.dispatchEvent(violation("trusted-types"));
      await vi.waitFor(() => {
        expect(ready).toEqual([["paypal"], []]);
      });
      button()?.dispatchEvent(violation("require-trusted-types-for"));
      document.dispatchEvent(violation("trusted-types"));
      expect(button()).toBeNull();
      expect(heights.at(-1)).toBe(0);
      expect(events.filter((event) => event.startsWith("failed"))).toEqual(["failed policy"]);
      // A later sheet does not bring it back.
      controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
      await Promise.resolve();
      expect(button()).toBeNull();
    });

    it("ignores violations of other directives", async () => {
      const { button, ready } = await shown();
      document.dispatchEvent(
        Object.assign(new Event("securitypolicyviolation", { bubbles: true }), {
          effectiveDirective: "img-src",
        }),
      );
      expect(button()).not.toBeNull();
      expect(ready).toEqual([["paypal"]]);
    });
  });

  it("removes its button on destroy and ignores a late sheet", async () => {
    const { controller, mounted, button, ready } = await shown();
    mounted.destroy();
    expect(button()).toBeNull();
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    await Promise.resolve();
    expect(ready).toEqual([["paypal"]]);
  });
});

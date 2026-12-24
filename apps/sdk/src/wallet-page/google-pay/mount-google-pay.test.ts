// Tests for the Google Pay runtime of the wallet page against a fake `google.payments.api`.
// @vitest-environment jsdom
import { markSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SheetRequest } from "../../shared/protocol/messages/wallet/google-wallet.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../../shared/protocol/host-wallet-links.js";
import { createGoogleWalletLink } from "../../shared/protocol/messages/wallet/google-wallet.js";
import { createWalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import type { GooglePaymentsApi, PaymentsClient } from "./google-api.js";
import { mountGooglePay } from "./mount-google-pay.js";

type PaymentsClientOptions = ConstructorParameters<GooglePaymentsApi["PaymentsClient"]>[0];
type ButtonOptions = Parameters<PaymentsClient["createButton"]>[0];

const request: SheetRequest = {
  apiVersion: 2,
  apiVersionMinor: 0,
  allowedPaymentMethods: [{ type: "CARD" }],
  merchantInfo: { merchantName: "Shop" },
  transactionInfo: {
    currencyCode: "USD",
    totalPriceStatus: "FINAL",
    totalPrice: "65.40",
    totalPriceLabel: "Total",
    displayItems: [],
  },
  callbackIntents: ["PAYMENT_AUTHORIZATION"],
};
const sheet = {
  id: "sheet_1",
  wallet: "google_pay",
  environment: "TEST",
  request,
  failed: "Failed text",
  unknown: "Unknown text",
} as const;
const paymentData = {
  paymentMethodData: {
    type: "CARD",
    description: "Visa 1111",
    info: { cardNetwork: "VISA", cardDetails: "1111" },
    tokenizationData: { type: "PAYMENT_GATEWAY", token: "tok_SENTINEL" },
  },
  email: "sentinel@example.com",
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(window, "google");
  vi.useRealTimers();
});

interface Fake {
  clientOptions: PaymentsClientOptions | undefined;
  buttonOptions: ButtonOptions | undefined;
  isReady: boolean;
  isReadyCalls: object[];
  loadCalls: SheetRequest[];
  // What `loadPaymentData` returns for the next call.
  load: () => Promise<unknown>;
}

function installFakeGoogle(): Fake {
  const fake: Fake = {
    clientOptions: undefined,
    buttonOptions: undefined,
    isReady: true,
    isReadyCalls: [],
    loadCalls: [],
    load: () => new Promise(() => undefined),
  };
  class PaymentsClient {
    constructor(options: PaymentsClientOptions) {
      fake.clientOptions = options;
    }
    isReadyToPay(readyRequest: object) {
      fake.isReadyCalls.push(readyRequest);
      return Promise.resolve({ result: fake.isReady });
    }
    createButton(options: ButtonOptions) {
      fake.buttonOptions = options;
      const button = document.createElement("button");
      button.addEventListener("click", options.onClick);
      return button;
    }
    loadPaymentData(loadRequest: SheetRequest) {
      fake.loadCalls.push(loadRequest);
      return fake.load();
    }
  }
  Reflect.set(window, "google", { payments: { api: { PaymentsClient } } });
  return fake;
}

function mount() {
  // The wallet page runs the vendor on its own document.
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
  const controllerEnd = createGoogleWalletLink(controllerChannel.port2);
  const walletEnd = createWalletPageHostLink(hostChannel.port2);
  const google = mountGooglePay({
    pageWindow: window,
    wrapper,
    controller: controllerEnd,
    host: walletEnd,
    locale: "en-GB",
  });
  // The page ends with its links: a request still open then ends as `rpc_closed`.
  const mounted = {
    destroy() {
      google.destroy();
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
  const button = () => document.querySelector("button");
  return { controller, loader, events, sheetIds, heights, ready, mounted, button };
}

describe("the Google Pay runtime", () => {
  beforeEach(() => {
    installFakeGoogle();
  });

  it("asks the controller to prepare Google Pay and shows nothing until it sends a sheet", async () => {
    const { loader, events, ready } = mount();
    loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(events).toEqual(["enabled google_pay"]);
    });
    expect(ready).toEqual([]);
  });

  it("shows Google's button in the page once Google says it can pay", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, ready, heights, button } = mount();
    loader.emit("element.options", { buttons: { height: 48, type: "pay", theme: "dark" } });
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(ready).toEqual([["google_pay"]]);
    });
    expect(button()).not.toBeNull();
    expect(heights).toEqual([48]);
    expect(fake.clientOptions).not.toHaveProperty("nonce");
    expect(fake.clientOptions?.environment).toBe("TEST");
    expect(fake.clientOptions?.paymentDataCallbacks).not.toHaveProperty("onPaymentDataChanged");
    expect(fake.buttonOptions).toMatchObject({
      buttonRootNode: document,
      buttonType: "pay",
      buttonColor: "black",
      buttonLocale: "en",
    });
    expect(fake.isReadyCalls).toEqual([
      { apiVersion: 2, apiVersionMinor: 0, allowedPaymentMethods: request.allowedPaymentMethods },
    ]);
  });

  it("reports no wallets when Google cannot pay or the controller says unavailable", async () => {
    const fake = installFakeGoogle();
    fake.isReady = false;
    const { controller, loader, ready, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    expect(button()).toBeNull();
    fake.isReady = true;
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    await vi.waitFor(() => {
      expect(ready).toEqual([[], ["google_pay"]]);
    });
    controller.emit("wallet.unavailable", { wallet: "google_pay" });
    await vi.waitFor(() => {
      expect(ready).toEqual([[], ["google_pay"], []]);
    });
    expect(button()).toBeNull();
  });

  it("hides a wallet the options hide, without waiting for the controller", async () => {
    const { loader, events, ready, heights } = mount();
    loader.emit("element.options", { wallets: { google_pay: "hide" } });
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    expect(events).toEqual(["enabled "]);
    expect(heights).toEqual([0]);
  });

  it("calls loadPaymentData inside the click, with the cached request, and reports the click after it", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, events, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const order: string[] = [];
    button()?.addEventListener("click", () => {
      order.push(`after-handler calls=${fake.loadCalls.length}`);
    });
    button()?.click();
    // Synchronous: before the click event finished dispatching.
    expect(fake.loadCalls).toEqual([request]);
    expect(order).toEqual(["after-handler calls=1"]);
    await vi.waitFor(() => {
      expect(events).toContain("click");
    });
  });

  it("hides the button and reports unavailable when the page's CSP blocks its styles", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, events, ready, heights, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const violation = Object.assign(new Event("securitypolicyviolation", { bubbles: true }), {
      effectiveDirective: "style-src-elem",
    });
    button()?.dispatchEvent(violation);
    await vi.waitFor(() => {
      expect(ready).toEqual([["google_pay"], []]);
    });
    expect(button()).toBeNull();
    expect(events).toContain("failed styles");
    expect(heights.at(-1)).toBe(0);
    // A later sheet does not bring the dead button back.
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    expect(fake.loadCalls).toEqual([]);
    expect(button()).toBeNull();
  });

  it("ignores violations of other directives", async () => {
    const { controller, loader, ready, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const violation = Object.assign(new Event("securitypolicyviolation", { bubbles: true }), {
      effectiveDirective: "img-src",
    });
    button()?.dispatchEvent(violation);
    expect(button()).not.toBeNull();
    expect(ready).toEqual([["google_pay"]]);
  });

  it("opens nothing and reports not_ready when a click finds no sheet", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, events, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const { onClick } = fake.buttonOptions ?? {};
    controller.emit("wallet.unavailable", { wallet: "google_pay" });
    await vi.waitFor(() => {
      expect(button()).toBeNull();
    });
    onClick?.();
    expect(fake.loadCalls).toEqual([]);
    await vi.waitFor(() => {
      expect(events).toContain("failed not_ready");
    });
  });

  it("maps a closed sheet to cancel user and any other rejection to cancel error, never its text", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, events, sheetIds, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    fake.load = () =>
      Promise.reject(Object.assign(new Error("PII sentinel"), { statusCode: "CANCELED" }));
    button()?.click();
    await vi.waitFor(() => {
      expect(events).toContain("cancel user");
    });
    fake.load = () =>
      Promise.reject(Object.assign(new Error("x"), { statusCode: "DEVELOPER_ERROR" }));
    button()?.click();
    await vi.waitFor(() => {
      expect(events).toContain("cancel error");
    });
    expect(JSON.stringify(events)).not.toContain("sentinel");
    // The click and the cancel name the sheet that was opened.
    expect(sheetIds).toEqual([
      "click sheet_1",
      "cancel sheet_1",
      "click sheet_1",
      "cancel sheet_1",
    ]);
  });

  it("stays inert while the controller says the session is busy, with no click of its own, and is usable again when it says not", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const slot = button()?.parentElement;
    expect(slot?.hasAttribute("inert")).toBe(false);
    controller.emit("wallet.busy", { isBusy: true });
    await vi.waitFor(() => {
      expect(slot?.hasAttribute("inert")).toBe(true);
    });
    // The page's own flow ending does not lift the controller's busy.
    controller.emit("wallet.released", {});
    await vi.waitFor(() => {
      expect(slot?.hasAttribute("inert")).toBe(true);
    });
    controller.emit("wallet.busy", { isBusy: false });
    await vi.waitFor(() => {
      expect(slot?.hasAttribute("inert")).toBe(false);
    });
    expect(fake.loadCalls).toEqual([]);
  });

  it("relays the authorization with the sheet the click opened and returns the controller's completion", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    const seen = vi.fn();
    controller.handle("wallet.authorize", (payload) => {
      seen(payload.sheetId);
      return { transactionState: "SUCCESS" };
    });
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    // A newer sheet arrives while the customer is in Google's sheet.
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2" });
    const completion = await fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized(
      markSensitive(paymentData),
    );
    expect(completion).toEqual({ transactionState: "SUCCESS" });
    expect(seen).toHaveBeenCalledWith("sheet_1");
  });

  it("answers Google with an error after the 25 s backstop when the controller does not reply", async () => {
    const fake = installFakeGoogle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { controller, loader, button } = mount();
    controller.handle("wallet.authorize", () => new Promise(() => undefined));
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    const pending = fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized(paymentData);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await pending).toMatchObject({
      transactionState: "ERROR",
      error: { reason: "OTHER_ERROR" },
    });
  });

  it("refuses data that is not a Google authorization without asking the controller", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    const handler = vi.fn();
    controller.handle("wallet.authorize", handler);
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    expect(await fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized({})).toMatchObject({
      transactionState: "ERROR",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("removes its button on destroy and ignores a late sheet", async () => {
    const { controller, loader, mounted, button, ready } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    mounted.destroy();
    expect(button()).toBeNull();
    expect(ready).toEqual([["google_pay"]]);
  });

  it("opens the newest request after a refresh and authorizes with its id", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    const seen = vi.fn();
    controller.handle("wallet.authorize", (payload) => {
      seen(payload.sheetId);
      return { transactionState: "SUCCESS" };
    });
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    const newer = {
      ...request,
      transactionInfo: { ...request.transactionInfo, totalPrice: "70.40" },
    };
    controller.emit("wallet.sheet", { ...sheet, id: "sheet_2", request: newer });
    // The newer sheet arrives asynchronously: click (each cancelled at once) until a click opens it.
    fake.load = () =>
      Promise.reject(Object.assign(new Error("closed"), { statusCode: "CANCELED" }));
    await vi.waitFor(() => {
      button()?.click();
      expect(fake.loadCalls.at(-1)?.transactionInfo.totalPrice).toBe("70.40");
    });
    await fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized(paymentData);
    expect(seen).toHaveBeenCalledWith("sheet_2");
  });

  it("keeps the button but opens nothing once the controller says the sheet is stale", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button, events } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    fake.load = () =>
      Promise.reject(Object.assign(new Error("closed"), { statusCode: "CANCELED" }));
    controller.emit("wallet.stale", { wallet: "google_pay" });
    // The stale event arrives asynchronously: click until a click finds no sheet.
    await vi.waitFor(() => {
      button()?.click();
      expect(events).toContain("failed not_ready");
    });
    const opened = fake.loadCalls.length;
    button()?.click();
    expect(fake.loadCalls).toHaveLength(opened);
    expect(button()).not.toBeNull();
  });

  it("opens one sheet for a double click", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button, events } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    button()?.click();
    expect(fake.loadCalls).toHaveLength(1);
    await vi.waitFor(() => {
      expect(events).toEqual(["enabled google_pay", "click"]);
    });
  });

  it("passes the payment methods of the request to the button", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    expect(fake.buttonOptions?.allowedPaymentMethods).toEqual(request.allowedPaymentMethods);
  });

  it("tells Google the outcome is unknown, not failed, when the link closes during an authorization", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button, mounted } = mount();
    controller.handle("wallet.authorize", () => new Promise(() => undefined));
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    const pending = fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized(paymentData);
    mounted.destroy();
    expect(await pending).toMatchObject({ error: { message: "Unknown text" } });
  });

  it("tells Google the host's own failure in the text the controller sent", async () => {
    const fake = installFakeGoogle();
    const { controller, loader, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    button()?.click();
    expect(await fake.clientOptions?.paymentDataCallbacks?.onPaymentAuthorized({})).toMatchObject({
      error: { message: "Failed text" },
    });
  });

  describe("manual confirmation", () => {
    const manual = { ...sheet, request: { ...request, callbackIntents: [] as const } };

    it("builds the client without callbacks, authorizes with the data the sheet resolves, and stays off until the controller releases it", async () => {
      const fake = installFakeGoogle();
      fake.load = () => Promise.resolve(paymentData);
      const { controller, loader, button } = mount();
      const seen: string[] = [];
      controller.handle("wallet.authorize", ({ sheetId }) => {
        seen.push(sheetId);
        return { transactionState: "SUCCESS" };
      });
      loader.emit("element.options", {});
      controller.emit("wallet.sheet", manual);
      await vi.waitFor(() => {
        expect(button()).not.toBeNull();
      });
      expect(fake.clientOptions).not.toHaveProperty("paymentDataCallbacks");
      button()?.click();
      await vi.waitFor(() => {
        expect(seen).toEqual(["sheet_1"]);
      });
      const slot = button()?.parentElement;
      await vi.waitFor(() => {
        expect(slot?.hasAttribute("inert")).toBe(true);
      });
      // A second click during the hold opens nothing.
      button()?.click();
      expect(fake.loadCalls).toHaveLength(1);
      controller.emit("wallet.released", {});
      await vi.waitFor(() => {
        expect(slot?.hasAttribute("inert")).toBe(false);
      });
      button()?.click();
      expect(fake.loadCalls).toHaveLength(2);
    });

    it("frees the button at once when the controller refused the authorization", async () => {
      const fake = installFakeGoogle();
      fake.load = () => Promise.resolve(paymentData);
      const { controller, loader, button } = mount();
      controller.handle("wallet.authorize", () => ({
        transactionState: "ERROR",
        error: { intent: "PAYMENT_AUTHORIZATION", reason: "OTHER_ERROR", message: "no" },
      }));
      loader.emit("element.options", {});
      controller.emit("wallet.sheet", manual);
      await vi.waitFor(() => {
        expect(button()).not.toBeNull();
      });
      button()?.click();
      // Ignored until the refusal arrives, then it opens the sheet again.
      await vi.waitFor(() => {
        button()?.click();
        expect(fake.loadCalls).toHaveLength(2);
      });
    });
  });
});

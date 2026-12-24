// Tests for the Apple Pay runtime of the wallet page against a fake `ApplePaySession`. The fake proves that `begin()` runs
// synchronously in the click handler and that every exit of a session releases the button; it proves nothing about Safari's own
// user gesture rules, which only a device shows.
// @vitest-environment jsdom
import { markSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppleSheetRequest } from "../../shared/protocol/messages/wallet/apple-wallet.js";
import { createAppleWalletLink } from "../../shared/protocol/messages/wallet/apple-wallet.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../../shared/protocol/host-wallet-links.js";
import { createWalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import { mountApplePay } from "./mount-apple-pay.js";

const SAFARI_17 =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const sheetRequest: AppleSheetRequest = {
  countryCode: "US",
  currencyCode: "USD",
  merchantCapabilities: ["supports3DS"],
  supportedNetworks: ["visa"],
  total: { label: "Shop", type: "final", amount: "65.40" },
  lineItems: [{ label: "Subtotal", type: "final", amount: "65.40" }],
};
const sheet = {
  id: "sheet_1",
  wallet: "apple_pay",
  request: sheetRequest,
  failed: "Failed text",
  unknown: "Unknown text",
} as const;
// What Safari hands `onpaymentauthorized`: the sentinels must never leave except over link C.
const payment = {
  token: {
    paymentData: { data: "SENTINEL_DATA", version: "EC_v1" },
    paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit", paymentPass: {} },
    transactionIdentifier: "tx_1",
  },
  billingContact: { givenName: "Ada", familyName: "Lovelace", countryCode: "gb", extra: 1 },
  shippingContact: { emailAddress: "sentinel@example.com", addressLines: ["1 Road"] },
};

interface FakeSession {
  version: number;
  request: unknown;
  begun: boolean;
  aborted: boolean;
  validated: object[];
  completed: { status: number; errors?: readonly unknown[] }[];
  onvalidatemerchant: (() => void) | null;
  onpaymentauthorized: ((event: { payment: unknown }) => void) | null;
  oncancel: (() => void) | null;
}
interface Fake {
  sessions: FakeSession[];
  supported: number[];
  canPay: () => boolean;
  constructorError: boolean;
  beginError: boolean;
  rejectValidation: boolean;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  Reflect.deleteProperty(window, "ApplePaySession");
  Reflect.deleteProperty(window, "ApplePayError");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function installFakeApple(userAgent = SAFARI_17): Fake {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
  const fake: Fake = {
    sessions: [],
    supported: [14, 12, 10, 6, 3],
    canPay: () => true,
    constructorError: false,
    beginError: false,
    rejectValidation: false,
  };
  class ApplePayError {
    readonly code: string;
    readonly field: undefined;
    readonly message: string;
    constructor(code: string, field: undefined, message: string) {
      this.code = code;
      this.field = field;
      this.message = message;
    }
  }
  class ApplePaySession implements FakeSession {
    static canMakePayments() {
      return fake.canPay();
    }
    static supportsVersion(version: number) {
      return fake.supported.includes(version);
    }
    begun = false;
    aborted = false;
    validated: object[] = [];
    completed: { status: number; errors?: readonly unknown[] }[] = [];
    onvalidatemerchant: (() => void) | null = null;
    onpaymentauthorized: ((event: { payment: unknown }) => void) | null = null;
    oncancel: (() => void) | null = null;
    readonly version: number;
    readonly request: unknown;
    constructor(version: number, request: unknown) {
      this.version = version;
      this.request = request;
      if (fake.constructorError) throw new Error("bad request");
      fake.sessions.push(this);
    }
    begin() {
      if (fake.beginError) throw new Error("not a gesture");
      this.begun = true;
    }
    abort() {
      this.aborted = true;
    }
    completeMerchantValidation(session: object) {
      if (fake.rejectValidation) throw new Error("rejected");
      this.validated.push(session);
    }
    completePayment(result: { status: number; errors?: readonly unknown[] }) {
      this.completed.push(result);
    }
  }
  // Safari's status constants are upper case.
  Reflect.set(ApplePaySession, "STATUS_SUCCESS", 0);
  Reflect.set(ApplePaySession, "STATUS_FAILURE", 1);
  Reflect.set(window, "ApplePaySession", ApplePaySession);
  Reflect.set(window, "ApplePayError", ApplePayError);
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
  const controllerEnd = createAppleWalletLink(controllerChannel.port2);
  const walletEnd = createWalletPageHostLink(hostChannel.port2);
  const apple = mountApplePay({
    pageWindow: window,
    wrapper,
    controller: controllerEnd,
    host: walletEnd,
    locale: "en-GB",
  });
  cleanups.push(() => {
    apple.destroy();
    controllerEnd.close();
    walletEnd.close();
    wrapper.remove();
    controller.close();
    loader.close();
  });
  const button = () => document.querySelector("button");
  // The page ends with its links: a request still open then ends as `rpc_closed`.
  const closeLinks = () => {
    controllerEnd.close();
  };
  return {
    controller,
    loader,
    events,
    sheetIds,
    heights,
    ready,
    button,
    closeLinks,
    destroy: apple.destroy,
  };
}

// A page with a sheet from the controller and its button shown.
async function shown(options: Parameters<ReturnType<typeof mount>["loader"]["emit"]>[1] = {}) {
  const page = mount();
  page.loader.emit("element.options", options);
  page.controller.emit("wallet.sheet", sheet);
  await vi.waitFor(() => {
    expect(page.button()).not.toBeNull();
  });
  return page;
}

describe("the Apple Pay runtime", () => {
  let fake: Fake;
  beforeEach(() => {
    fake = installFakeApple();
  });

  describe("availability", () => {
    it("asks the controller to prepare Apple Pay and shows nothing until it sends a sheet", async () => {
      const { loader, events, ready } = mount();
      loader.emit("element.options", {});
      await vi.waitFor(() => {
        expect(events).toEqual(["enabled apple_pay"]);
      });
      expect(ready).toEqual([]);
    });

    it("never asks for Apple Pay outside Safari 17 or later, and never touches the session API", async () => {
      for (const agent of [CHROME, SAFARI_17.replace("Version/17.4", "Version/16.6")]) {
        fake = installFakeApple(agent);
        const canPay = vi.fn(() => true);
        fake.canPay = canPay;
        const { loader, events, ready, heights, button } = mount();
        loader.emit("element.options", {});
        await vi.waitFor(() => {
          expect(ready).toEqual([[]]);
        });
        expect(events).toEqual(["enabled "]);
        expect(heights).toEqual([0]);
        expect(button()).toBeNull();
        expect(canPay).not.toHaveBeenCalled();
      }
    });

    it("reports no wallet when there is no ApplePaySession, or the device cannot pay, or Safari throws", async () => {
      Reflect.deleteProperty(window, "ApplePaySession");
      const none = mount();
      none.loader.emit("element.options", {});
      await vi.waitFor(() => {
        expect(none.ready).toEqual([[]]);
      });
      fake = installFakeApple();
      fake.canPay = () => false;
      const cannot = mount();
      cannot.loader.emit("element.options", {});
      await vi.waitFor(() => {
        expect(cannot.events).toEqual(["enabled "]);
      });
      fake.canPay = () => {
        throw new Error("not allowed in this frame");
      };
      const throws = mount();
      throws.loader.emit("element.options", {});
      await vi.waitFor(() => {
        expect(throws.events).toEqual(["enabled "]);
      });
    });

    it("asks for nothing when the merchant hides Apple Pay", async () => {
      const { loader, events, ready } = mount();
      loader.emit("element.options", { wallets: { apple_pay: "hide" } });
      await vi.waitFor(() => {
        expect(ready).toEqual([[]]);
      });
      expect(events).toEqual(["enabled "]);
    });

    it("shows the native button with the merchant's look once the controller sends a sheet", async () => {
      const { ready, heights, button } = await shown({
        buttons: { height: 48, type: "checkout", theme: "light" },
      });
      expect(ready).toEqual([["apple_pay"]]);
      expect(heights).toEqual([48]);
      expect(button()?.dataset["type"]).toBe("check-out");
      expect(button()?.dataset["style"]).toBe("white-outline");
      expect(button()?.getAttribute("style")).toBeNull();
    });

    it("maps `pay` to the plain button and `auto` to the black one", async () => {
      const { button } = await shown({ buttons: { type: "pay" } });
      expect(button()?.dataset["type"]).toBe("plain");
      expect(button()?.dataset["style"]).toBe("black");
    });

    it("uses the newest session version this Safari supports", async () => {
      fake.supported = [10, 6, 3];
      const { button } = await shown();
      button()?.click();
      expect(fake.sessions[0]?.version).toBe(10);
    });

    it("shows nothing when Safari supports none of the versions, and when the controller says unavailable", async () => {
      fake.supported = [];
      const none = mount();
      none.loader.emit("element.options", {});
      none.controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(none.ready).toEqual([[]]);
      });
      fake.supported = [14];
      const page = await shown();
      page.controller.emit("wallet.unavailable", { wallet: "apple_pay" });
      await vi.waitFor(() => {
        expect(page.button()).toBeNull();
      });
      expect(page.ready).toEqual([["apple_pay"], []]);
    });

    it("ignores another wallet's sheet", async () => {
      const { controller, loader, ready } = mount();
      loader.emit("element.options", {});
      controller.emit("wallet.sheet", {
        id: "sheet_g",
        wallet: "google_pay",
        environment: "TEST",
        request: {
          apiVersion: 2,
          apiVersionMinor: 0,
          allowedPaymentMethods: [],
          merchantInfo: { merchantName: "Shop" },
          transactionInfo: {
            currencyCode: "USD",
            totalPriceStatus: "FINAL",
            totalPrice: "1.00",
            totalPriceLabel: "Total",
            displayItems: [],
          },
          callbackIntents: [],
        },
        failed: "f",
        unknown: "u",
      });
      loader.emit("element.options", { buttons: { height: 41 } });
      await vi.waitFor(() => {
        expect(ready).toEqual([]);
      });
      expect(document.querySelector("button")).toBeNull();
    });
  });

  describe("the click", () => {
    it("starts the session inside the click handler, before anything else can run, with the controller's request", async () => {
      const { button, events } = await shown();
      button()?.click();
      // Nothing was awaited: the session had begun when `click()` returned.
      expect(fake.sessions).toHaveLength(1);
      expect(fake.sessions[0]?.begun).toBe(true);
      expect(fake.sessions[0]?.request).toEqual(sheetRequest);
      await vi.waitFor(() => {
        expect(events).toContain("click");
      });
    });

    it("ignores a second click while a session is open, and keeps the button inert", async () => {
      const { button } = await shown();
      button()?.click();
      button()?.click();
      expect(fake.sessions).toHaveLength(1);
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(true);
    });

    it("opens nothing and reports not_ready when the sheet is stale", async () => {
      const { button, controller, events } = await shown();
      controller.emit("wallet.stale", { wallet: "apple_pay" });
      // The stale message arrives asynchronously: a click before it opens a session, which the customer then cancels.
      await vi.waitFor(() => {
        button()?.click();
        fake.sessions.at(-1)?.oncancel?.();
        expect(events).toContain("failed not_ready");
      });
      const opened = fake.sessions.length;
      button()?.click();
      expect(fake.sessions).toHaveLength(opened);
    });

    it("releases the button and reports an error when Safari refuses the request or the start", async () => {
      const { button, events } = await shown();
      fake.constructorError = true;
      button()?.click();
      await vi.waitFor(() => {
        expect(events).toEqual(["enabled apple_pay", "cancel error"]);
      });
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(false);
      fake.constructorError = false;
      fake.beginError = true;
      button()?.click();
      await vi.waitFor(() => {
        expect(events.filter((event) => event === "cancel error")).toHaveLength(2);
      });
      expect(events).not.toContain("click");
      fake.beginError = false;
      button()?.click();
      expect(fake.sessions.at(-1)?.begun).toBe(true);
    });

    it("reports a cancel by the customer and releases the button", async () => {
      const { button, events, sheetIds } = await shown();
      button()?.click();
      fake.sessions[0]?.oncancel?.();
      await vi.waitFor(() => {
        expect(events).toContain("cancel user");
      });
      expect(sheetIds).toEqual(["click sheet_1", "cancel sheet_1"]);
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(false);
      button()?.click();
      expect(fake.sessions).toHaveLength(2);
    });
  });

  describe("merchant validation", () => {
    it("takes a fresh merchant session from the controller and completes the validation with it, never reading the validation URL", async () => {
      const { button, controller } = await shown();
      const handler = vi.fn(() => ({ merchantSession: { merchantSessionIdentifier: "m1" } }));
      controller.handle("wallet.validate", handler);
      button()?.click();
      fake.sessions[0]?.onvalidatemerchant?.();
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.validated).toEqual([{ merchantSessionIdentifier: "m1" }]);
      });
      expect(handler).toHaveBeenCalledWith({ sheetId: "sheet_1" });
    });

    it("aborts the sheet, reports one error and releases the button when the controller has no session", async () => {
      const { button, controller, events } = await shown();
      controller.handle("wallet.validate", () => ({}));
      button()?.click();
      fake.sessions[0]?.onvalidatemerchant?.();
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.aborted).toBe(true);
      });
      // Safari may fire `oncancel` for an aborted session; it is not a second event.
      fake.sessions[0]?.oncancel?.();
      expect(events.filter((event) => event.startsWith("cancel"))).toEqual(["cancel error"]);
      expect(fake.sessions[0]?.validated).toEqual([]);
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(false);
    });

    it("aborts when the controller's reply is a refusal of the link, or when Safari rejects the session", async () => {
      const { button, controller, events } = await shown();
      controller.handle("wallet.validate", () => {
        throw new Error("refused");
      });
      button()?.click();
      fake.sessions[0]?.onvalidatemerchant?.();
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.aborted).toBe(true);
      });
      controller.handle("wallet.validate", () => ({ merchantSession: { a: 1 } }));
      fake.rejectValidation = true;
      button()?.click();
      const second = fake.sessions[1];
      second?.onvalidatemerchant?.();
      await vi.waitFor(() => {
        expect(second?.aborted).toBe(true);
      });
      expect(events.filter((event) => event === "cancel error")).toHaveLength(2);
    });

    it("aborts after 17 s when the controller never answers, a little above its own 15 s deadline", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { button, controller, loader } = mount();
      controller.handle("wallet.validate", () => new Promise(() => undefined));
      loader.emit("element.options", {});
      controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(button()).not.toBeNull();
      });
      button()?.click();
      fake.sessions[0]?.onvalidatemerchant?.();
      await vi.advanceTimersByTimeAsync(16_999);
      expect(fake.sessions[0]?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.sessions[0]?.aborted).toBe(true);
    });
  });

  describe("the authorization", () => {
    it("sends the token and contacts over the link as Sensitive and completes the payment only after the controller's reply", async () => {
      const { button, controller } = await shown();
      let reply: (value: { status: "success" }) => void = () => undefined;
      const handler = vi.fn(
        () =>
          new Promise<{ status: "success" }>((resolve) => {
            reply = resolve;
          }),
      );
      controller.handle("wallet.authorize", handler);
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment });
      await vi.waitFor(() => {
        expect(handler).toHaveBeenCalledOnce();
      });
      expect(fake.sessions[0]?.completed).toEqual([]);
      expect(handler).toHaveBeenCalledWith({
        wallet: "apple_pay",
        sheetId: "sheet_1",
        authorization: markSensitive({
          // The JSON text exactly as the page serialized it; no key of Safari's other than the ones the controller reads.
          paymentData: JSON.stringify(payment.token.paymentData),
          paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit" },
          transactionIdentifier: "tx_1",
          billingContact: { givenName: "Ada", familyName: "Lovelace", countryCode: "gb" },
          shippingContact: { emailAddress: "sentinel@example.com", addressLines: ["1 Road"] },
        }),
      });
      // The sheet stays open and the button off until the payment is answered.
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(true);
      reply({ status: "success" });
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.completed).toEqual([{ status: 0 }]);
      });
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(false);
      // A cancel after the payment was completed is not the customer's.
      fake.sessions[0]?.oncancel?.();
    });

    it("completes with a failure and the catalog text the controller sent, as Apple's own error", async () => {
      const { button, controller, events } = await shown();
      controller.handle("wallet.authorize", () => ({
        status: "failure" as const,
        errors: [{ code: "unknown" as const, message: "Card declined" }],
      }));
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment });
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.completed).toHaveLength(1);
      });
      const [result] = fake.sessions[0]?.completed ?? [];
      expect(result?.status).toBe(1);
      expect(result?.errors).toMatchObject([{ code: "unknown", message: "Card declined" }]);
      expect(events).not.toContain("cancel user");
      expect(button()?.parentElement?.hasAttribute("inert")).toBe(false);
    });

    it("refuses what is not an Apple authorization without asking the controller", async () => {
      const { button, controller } = await shown();
      const handler = vi.fn();
      controller.handle("wallet.authorize", handler);
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment: { token: {} } });
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.completed).toHaveLength(1);
      });
      expect(handler).not.toHaveBeenCalled();
      expect(fake.sessions[0]?.completed[0]).toMatchObject({
        status: 1,
        errors: [{ message: "Failed text" }],
      });
    });

    it("tells the customer the payment may have gone through when the link closed under the request", async () => {
      const { button, controller, closeLinks } = await shown();
      controller.handle("wallet.authorize", () => new Promise(() => undefined));
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment });
      closeLinks();
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.completed).toHaveLength(1);
      });
      expect(fake.sessions[0]?.completed[0]).toMatchObject({
        errors: [{ message: "Unknown text" }],
      });
    });

    it("completes with a failure after the 28 s backstop, above the controller's 25 s budget and below Apple's 30 s", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { button, controller, loader } = mount();
      controller.handle("wallet.authorize", () => new Promise(() => undefined));
      loader.emit("element.options", {});
      controller.emit("wallet.sheet", sheet);
      await vi.waitFor(() => {
        expect(button()).not.toBeNull();
      });
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment });
      await vi.advanceTimersByTimeAsync(27_999);
      expect(fake.sessions[0]?.completed).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.sessions[0]?.completed[0]).toMatchObject({
        status: 1,
        errors: [{ message: "Failed text" }],
      });
    });

    it("keeps the token and contacts out of the click, cancel and failed events it emits", async () => {
      const { button, controller, events } = await shown();
      controller.handle("wallet.authorize", () => ({ status: "success" as const }));
      button()?.click();
      fake.sessions[0]?.onpaymentauthorized?.({ payment });
      await vi.waitFor(() => {
        expect(fake.sessions[0]?.completed).toHaveLength(1);
      });
      expect(JSON.stringify(events)).not.toMatch(/SENTINEL|Lovelace/);
    });
    describe("the page ends", () => {
      it("closes an open sheet and tells nobody, and answers a merchant session that comes later with nothing", async () => {
        const { button, controller, destroy, events } = await shown();
        let reply: (answer: { merchantSession?: Record<string, unknown> }) => void = () =>
          undefined;
        controller.handle(
          "wallet.validate",
          () =>
            new Promise((resolve) => {
              reply = resolve;
            }),
        );
        button()?.click();
        fake.sessions[0]?.onvalidatemerchant?.();
        destroy();
        expect(fake.sessions[0]?.aborted).toBe(true);
        expect(button()).toBeNull();
        reply({ merchantSession: { merchantSessionIdentifier: "m1" } });
        await Promise.resolve();
        expect(fake.sessions[0]?.validated).toEqual([]);
        expect(events).not.toContain("cancel error");
        expect(events).not.toContain("cancel user");
      });

      it("ignores its own session's cancel after the page ended", async () => {
        const { button, destroy, events } = await shown();
        button()?.click();
        await vi.waitFor(() => {
          expect(events).toContain("click");
        });
        destroy();
        fake.sessions[0]?.oncancel?.();
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(events).toEqual(["enabled apple_pay", "click"]);
      });
    });
  });
});

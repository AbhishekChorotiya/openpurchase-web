// One minimal fake vendor and one sheet for each wallet page, so a test can run the same lifecycle against every page. The
// per-wallet test files hold the deep cases (the vendor's own flow); this holds only what every page shares.
import { vi } from "vitest";
import type * as z from "zod/mini";

import { createWalletSiblingLink } from "../shared/protocol/controller-wallet-links.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../shared/protocol/host-wallet-links.js";
import type { controllerToWallet } from "../shared/protocol/messages/wallet/controller-wallet.js";
import { createAppleWalletLink } from "../shared/protocol/messages/wallet/apple-wallet.js";
import {
  createGoogleWalletLink,
  type SheetRequest,
} from "../shared/protocol/messages/wallet/google-wallet.js";
import { createPaypalWalletLink } from "../shared/protocol/messages/wallet/paypal-wallet.js";
import { mountApplePay } from "./apple-pay/mount-apple-pay.js";
import { mountGooglePay } from "./google-pay/mount-google-pay.js";
import { mountPaypal } from "./paypal/mount-paypal.js";

const SAFARI_17 =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const TEXTS = { failed: "Failed text", unknown: "Unknown text" };

type SheetMessage = z.input<(typeof controllerToWallet)["events"]["wallet.sheet"]>;
type Mount = (input: {
  pageWindow: Window;
  wrapper: HTMLElement;
  port: MessagePort;
  host: ReturnType<typeof createWalletPageHostLink>;
}) => { destroy: () => void; close: () => void };

export interface WalletPageCase {
  readonly wallet: "google_pay" | "apple_pay" | "paypal";
  /** The element the page's button is: what the customer clicks. */
  readonly buttonSelector: string;
  readonly sheet: SheetMessage;
  /** Puts the wallet's fake vendor on `window`; returns what removes it. */
  readonly install: () => () => void;
  readonly mount: Mount;
}

const googleRequest: SheetRequest = {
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

export const WALLET_PAGE_CASES: readonly WalletPageCase[] = [
  {
    wallet: "google_pay",
    buttonSelector: "button",
    sheet: {
      id: "sheet_1",
      wallet: "google_pay",
      environment: "TEST",
      request: googleRequest,
      ...TEXTS,
    },
    install() {
      class PaymentsClient {
        isReadyToPay = () => Promise.resolve({ result: true });
        createButton({ onClick }: { onClick: () => void }) {
          const button = document.createElement("button");
          button.addEventListener("click", onClick);
          return button;
        }
        loadPaymentData = () => new Promise(() => undefined);
      }
      Reflect.set(window, "google", { payments: { api: { PaymentsClient } } });
      return () => Reflect.deleteProperty(window, "google");
    },
    mount({ pageWindow, wrapper, port, host }) {
      const controller = createGoogleWalletLink(port);
      const page = mountGooglePay({ pageWindow, wrapper, controller, host, locale: "en" });
      return {
        destroy: page.destroy,
        close: () => {
          controller.close();
        },
      };
    },
  },
  {
    wallet: "apple_pay",
    buttonSelector: "button",
    sheet: {
      id: "sheet_1",
      wallet: "apple_pay",
      request: {
        countryCode: "US",
        currencyCode: "USD",
        merchantCapabilities: ["supports3DS"],
        supportedNetworks: ["visa"],
        total: { label: "Shop", type: "final", amount: "65.40" },
        lineItems: [],
      },
      ...TEXTS,
    },
    install() {
      const agent = vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(SAFARI_17);
      class ApplePaySession {
        static canMakePayments = () => true;
        static supportsVersion = () => true;
        begin = () => undefined;
        abort = () => undefined;
      }
      // Safari's status constants are upper case.
      Reflect.set(ApplePaySession, "STATUS_SUCCESS", 0);
      Reflect.set(ApplePaySession, "STATUS_FAILURE", 1);
      Reflect.set(window, "ApplePaySession", ApplePaySession);
      return () => {
        agent.mockRestore();
        Reflect.deleteProperty(window, "ApplePaySession");
      };
    },
    mount({ pageWindow, wrapper, port, host }) {
      const controller = createAppleWalletLink(port);
      const page = mountApplePay({ pageWindow, wrapper, controller, host, locale: "en" });
      return {
        destroy: page.destroy,
        close: () => {
          controller.close();
        },
      };
    },
  },
  {
    wallet: "paypal",
    buttonSelector: "paypal-button",
    sheet: {
      id: "sheet_1",
      wallet: "paypal",
      environment: "TEST",
      clientId: "CLIENT_ID_SANDBOX_1",
      currency: "USD",
      ...TEXTS,
    },
    install() {
      const media = Reflect.get(window, "matchMedia");
      // jsdom has no matchMedia; a regular browser tab is not a standalone web app.
      Reflect.set(window, "matchMedia", () => ({ matches: false }));
      Reflect.set(window, "paypal", {
        isBrowserSupportedByPayPal: () => true,
        createInstance: () =>
          Promise.resolve({
            findEligibleMethods: () => Promise.resolve({ isEligible: () => true }),
            createPayPalOneTimePaymentSession: () => ({
              start: () => new Promise(() => undefined),
            }),
          }),
      });
      return () => {
        Reflect.set(window, "matchMedia", media);
        Reflect.deleteProperty(window, "paypal");
      };
    },
    mount({ pageWindow, wrapper, port, host }) {
      const controller = createPaypalWalletLink(port);
      const page = mountPaypal({ pageWindow, wrapper, controller, host, locale: "en" });
      return {
        destroy: page.destroy,
        close: () => {
          controller.close();
        },
      };
    },
  },
];

/** A wallet page mounted on its own document with both links, and the controller's and loader's ends of them. */
export function mountWalletPage(wallet: WalletPageCase) {
  const wrapper = document.body.appendChild(document.createElement("div"));
  const controllerChannel = new MessageChannel();
  const hostChannel = new MessageChannel();
  const controller = createWalletSiblingLink(controllerChannel.port1);
  const loader = createHostWalletLink(hostChannel.port1);
  const events: string[] = [];
  const ready: unknown[] = [];
  const heights: number[] = [];
  controller.on("wallet.enabled", ({ wallets }) => {
    events.push(`enabled ${wallets.join()}`);
  });
  controller.on("wallet.ready", ({ wallets }) => {
    ready.push(wallets);
  });
  controller.on("wallet.failed", ({ reason }) => {
    events.push(`failed ${reason}`);
  });
  loader.on("element.resize", ({ height }) => {
    heights.push(height);
  });
  const hostEnd = createWalletPageHostLink(hostChannel.port2);
  const page = wallet.mount({
    pageWindow: window,
    wrapper,
    port: controllerChannel.port2,
    host: hostEnd,
  });
  const end = (): void => {
    page.destroy();
    page.close();
    hostEnd.close();
    wrapper.remove();
    controller.close();
    loader.close();
  };
  const button = () => document.querySelector<HTMLElement>(wallet.buttonSelector);
  return { controller, loader, events, ready, heights, button, destroy: page.destroy, end };
}

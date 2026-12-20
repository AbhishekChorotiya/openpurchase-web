// A fake PayPal JS SDK v6 served for every URL under PayPal's `/web-sdk/` path, so no spec loads PayPal's real script (no network): the
// page asks for the real pinned URL and the browser gets this body. It proves how the SDK drives PayPal (`start()` ran inside the click
// handler with the order as a promise, what the page answered to the callbacks) and that the page's real header (no inline script, Trusted
// Types names) lets a v6-shaped script run. It does NOT prove PayPal's real button, eligibility, popup or order; the canary and the owner's
// sandbox run (doc 22) do. The script runs inside the wallet page, so the helpers below reach its frame.
import { expect, type Frame, type FrameLocator, type Page, type Route } from "@playwright/test";

import { expressFrame, WALLET_ORIGIN } from "./fake-google-pay.js";

/** The pinned core script of the development build (the sandbox host); a version bump is a reviewed change of this line too. */
export const PAYPAL_CORE_URL = "https://www.sandbox.paypal.com/web-sdk/v6.74.0/core";

/** The order id the mock backend's E9 makes: the only one its confirm accepts. */
export const MOCK_ORDER_ID = "MOCKPAYPALORDER0001";

/** Strings only PayPal's side holds; none may reach the merchant page, an event or the console. */
export const PAYPAL_SENTINEL = {
  payerId: "PAYER_SENTINEL_77",
  errorText: "PII sentinel paypal error text",
} as const;

export interface FakePaypalCall {
  readonly inHandler: boolean;
  readonly userActivation: boolean;
  readonly presentationMode: string;
  /** What the order promise resolved to; undefined while pending or when it was rejected. */
  readonly orderId?: string;
}

export interface FakePaypalOptions {
  /** False makes `findEligibleMethods` answer that PayPal cannot pay. */
  readonly isEligible?: boolean;
  /** True makes `createInstance` wait until the test calls `finishPaypalInit` (an SDK that never initialises in time). */
  readonly isHung?: boolean;
}

declare global {
  interface Window {
    /** Absent until the PayPal wallet page loads the fake script. */
    __fakePaypal?: {
      url: string;
      createCalls: { clientId: string; components: string[] }[];
      eligibilityCalls: { currencyCode: string }[];
      calls: FakePaypalCall[];
      /** Lets a hung `createInstance` go on. */
      finishInit(): void;
      /** The customer approves in the popup; `orderId` defaults to the one the open call got. */
      approve(orderId?: string): void;
      /** The customer closes the popup (or cancels in it). */
      cancel(): void;
      /** PayPal reports an error with this text. */
      fail(text: string): void;
    };
  }
}

const sdk = (options: FakePaypalOptions): string => `(() => {
  const options = ${JSON.stringify(options)};
  const payerId = ${JSON.stringify(PAYPAL_SENTINEL.payerId)};
  // The real script creates its Trusted Types policies by these names; the page's header names them.
  const lit = window.trustedTypes ? trustedTypes.createPolicy("lit-html", { createHTML: (html) => html }) : undefined;
  if (window.trustedTypes) trustedTypes.createPolicy("paypal-web-sdk", { createScriptURL: (url) => url });
  const fake = {
    url: document.currentScript ? document.currentScript.src : "",
    createCalls: [], eligibilityCalls: [], calls: [],
    finishInit() {}, approve() {}, cancel() {}, fail() {},
  };
  window.__fakePaypal = fake;
  // The click event is being dispatched while a listener of the page runs: capture sets it, the bubble phase at the window ends it.
  let isDispatching = false;
  addEventListener("click", () => { isDispatching = true; }, { capture: true });
  addEventListener("click", () => { isDispatching = false; });
  class PaypalButton extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({ mode: "open" });
      // No inline style attribute: the page's header has no style-src-attr.
      const html = "<button type='button'>Fake PayPal</button>";
      root.innerHTML = lit ? lit.createHTML(html) : html;
      root.firstElementChild.style.display = "block";
      root.firstElementChild.style.width = "100%";
      root.firstElementChild.style.height = "40px";
    }
  }
  customElements.define("paypal-button", PaypalButton);
  window.paypal = {
    version: "6.74.0",
    isBrowserSupportedByPayPal: () => true,
    async createInstance({ clientId, components }) {
      fake.createCalls.push({ clientId, components: [...components] });
      if (options.isHung) await new Promise((resolve) => { fake.finishInit = resolve; });
      return {
        async findEligibleMethods(request) {
          fake.eligibilityCalls.push({ currencyCode: request.currencyCode });
          return { isEligible: (method) => options.isEligible !== false && method === "paypal" };
        },
        createPayPalOneTimePaymentSession(callbacks) {
          fake.approve = (orderId) => {
            const last = fake.calls[fake.calls.length - 1];
            callbacks.onApprove({ orderId: orderId !== undefined ? orderId : last && last.orderId, payerId });
          };
          fake.cancel = () => callbacks.onCancel();
          fake.fail = (text) => callbacks.onError(new Error(text));
          return {
            async start(startOptions, order) {
              const call = { inHandler: isDispatching, userActivation: navigator.userActivation.isActive, presentationMode: startOptions.presentationMode };
              fake.calls.push(call);
              try {
                call.orderId = (await order).orderId;
              } catch {
                // PayPal's loading page gives up on a rejected order and reports it.
                callbacks.onError(new Error(${JSON.stringify(PAYPAL_SENTINEL.errorText)}));
              }
            },
          };
        },
      };
    },
  };
})();`;

/** Serves the fake in place of PayPal's script (every version, both hosts) for this page. */
export async function routeFakePaypal(page: Page, options: FakePaypalOptions = {}): Promise<void> {
  const serve = (route: Route) =>
    route.fulfill({ contentType: "text/javascript", body: sdk(options) });
  await page.route("https://www.sandbox.paypal.com/web-sdk/**", serve);
  await page.route("https://www.paypal.com/web-sdk/**", serve);
}

/** The PayPal wallet page's frame, once it exists (the express frame nests one page for each wallet). */
export const paypalFrame = (page: Page): Frame | undefined =>
  page
    .frames()
    .find(
      (frame) =>
        frame.url().startsWith(`${WALLET_ORIGIN}/`) && frame.url().includes("/paypal.html"),
    );

const paypalPage = (page: Page): FrameLocator =>
  expressFrame(page).frameLocator('iframe[src*="/paypal.html"]');

/**
 * Clicks PayPal's button the way a customer does (scrolled into view first, like the Google helper: see there). The page keeps its slot
 * `inert` while the session cannot start a flow, and an inert slot takes no click. A customer clicks once the button is usable, so
 * this waits for the same observable state (the slot is no longer inert) instead of for the merchant's `ready` or `cancel` event.
 */
export async function clickPaypalButton(page: Page): Promise<void> {
  await page.locator("#express").scrollIntoViewIfNeeded();
  const button = paypalPage(page).getByRole("button", { name: "Fake PayPal" });
  await expect(button).toBeVisible();
  await expect
    .poll(
      async () =>
        (await paypalFrame(page)?.evaluate(() => document.querySelector("[inert]") === null)) ??
        false,
      {
        message: "the PayPal page keeps its button inert",
      },
    )
    .toBe(true);
  await button.evaluate(
    (element) =>
      new Promise<void>((resolve) => {
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            resolve();
          }
        });
        observer.observe(element);
      }),
  );
  await button.click();
}

/** What the fake recorded in the wallet page; empty while the page is not there. */
export async function paypalCalls(page: Page): Promise<FakePaypalCall[]> {
  try {
    return (await paypalFrame(page)?.evaluate(() => window.__fakePaypal?.calls ?? [])) ?? [];
  } catch {
    // The page navigated while the poll ran.
    return [];
  }
}

/** The script URL, the instance and eligibility calls the fake saw. */
export async function paypalSetup(page: Page) {
  return paypalFrame(page)?.evaluate(() => {
    const fake = window.__fakePaypal;
    return (
      fake && {
        url: fake.url,
        createCalls: fake.createCalls,
        eligibilityCalls: fake.eligibilityCalls,
      }
    );
  });
}

/** A hung SDK finishes initialising (see `isHung`). */
export async function finishPaypalInit(page: Page): Promise<void> {
  await paypalFrame(page)?.evaluate(() => {
    window.__fakePaypal?.finishInit();
  });
}

/** The customer approves in the popup. */
export async function approvePaypal(page: Page, orderId?: string): Promise<void> {
  await paypalFrame(page)?.evaluate((id) => {
    window.__fakePaypal?.approve(id);
  }, orderId);
}

/** The customer closes the popup. */
export async function cancelPaypal(page: Page): Promise<void> {
  await paypalFrame(page)?.evaluate(() => {
    window.__fakePaypal?.cancel();
  });
}

/** PayPal reports an error with `text` (PayPal's text, which must stay on the page). */
export async function failPaypal(page: Page, text: string): Promise<void> {
  await paypalFrame(page)?.evaluate((message) => {
    window.__fakePaypal?.fail(message);
  }, text);
}

/** Whether the page keeps its button off (a click is open): the browser then ignores a second click. */
export async function isPaypalInert(page: Page): Promise<boolean> {
  return (
    (await paypalFrame(page)?.evaluate(() => document.querySelector("[inert]") !== null)) ?? false
  );
}

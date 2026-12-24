// A fake Google `pay.js` served for the real URL (no allowlist special case in the SDK), so a spec can see how the SDK calls Google:
// whether `loadPaymentData` ran inside the click handler (`inHandler`; `userActivation` only shows the click was a real one), and what the wallet page answered to the authorization.
// The script runs inside the wallet page (the wallet origin, nested two frames under the merchant page), so the helpers below reach its frame.
import type { Frame, FrameLocator, Page } from "@playwright/test";

/** The wallet origin the dev servers use: another site than the SDK origin (`localhost`) and the merchant page. */
export const WALLET_ORIGIN = "http://127.0.0.1:9051";

/** Strings only the customer's wallet holds; none may reach the merchant page, an event or the console. */
export const SENTINEL = {
  token: "tok_SENTINEL_0000",
  email: "sentinel.contact@example.invalid",
  name: "Sentinel Customer",
  street: "77 Sentinel Street",
  phone: "+15550001234",
} as const;

export interface FakeCall {
  readonly inHandler: boolean;
  readonly userActivation: boolean;
  readonly request: {
    readonly transactionInfo: {
      readonly totalPrice: string;
      readonly displayItems: readonly { readonly label: string; readonly price: string }[];
    };
    readonly shippingAddressRequired?: boolean;
    readonly emailRequired?: boolean;
    /** Empty for manual confirmation. */
    readonly callbackIntents: readonly string[];
  };
}

declare global {
  interface Window {
    /** Absent until the page loads the fake script. */
    __fakeGoogle?: {
      calls: FakeCall[];
      /** Answers the open sheet the way Google does once the customer pays; resolves with the host's reply. */
      authorize(): Promise<{ transactionState: string }>;
      /** Closes the open sheet the way a customer's cancel does. */
      cancel(): void;
    };
  }
}

const PAY_JS = `(() => {
  const sentinel = ${JSON.stringify(SENTINEL)};
  const address = { name: sentinel.name, address1: sentinel.street, locality: "Berlin", administrativeArea: "BE", postalCode: "10115", countryCode: "DE", phoneNumber: sentinel.phone };
  const paymentData = {
    paymentMethodData: {
      type: "CARD", description: "Visa 1111",
      info: { cardNetwork: "VISA", cardDetails: "1111", cardFundingSource: "DEBIT", billingAddress: address },
      tokenizationData: { type: "PAYMENT_GATEWAY", token: sentinel.token },
    },
    email: sentinel.email,
    shippingAddress: address,
  };
  const fake = { calls: [], authorize: async () => ({ transactionState: "NO_SHEET" }), cancel() {} };
  window.__fakeGoogle = fake;
  class PaymentsClient {
    constructor(options) {
      this.options = options;
    }
    isReadyToPay() { return Promise.resolve({ result: true }); }
    createButton({ onClick }) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Fake Google Pay";
      button.style.cssText = "display:block;width:100%;height:40px";
      button.addEventListener("click", () => {
        inHandler = true;
        try { onClick(); } finally { inHandler = false; }
      });
      return button;
    }
    loadPaymentData(request) {
      fake.calls.push({ inHandler, userActivation: navigator.userActivation.isActive, request: JSON.parse(JSON.stringify(request)) });
      return new Promise((resolve, reject) => {
        fake.authorize = async () => {
          // Manual confirmation has no callback: the sheet closes and the promise resolves with the data.
          if (!this.options.paymentDataCallbacks) {
            resolve(paymentData);
            return { transactionState: "SUCCESS" };
          }
          const reply = await this.options.paymentDataCallbacks.onPaymentAuthorized(paymentData);
          if (reply.transactionState === "SUCCESS") resolve(paymentData);
          return reply;
        };
        fake.cancel = () => reject({ statusCode: "CANCELED", statusMessage: sentinel.email });
      });
    }
  }
  let inHandler = false;
  window.google = { payments: { api: { PaymentsClient } } };
})();`;

/** Serves the fake in place of Google's script for this page. */
export async function routeFakeGooglePay(page: Page): Promise<void> {
  await page.route("https://pay.google.com/gp/p/js/pay.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: PAY_JS }),
  );
}

/**
 * The Google Pay wallet page's frame, once it exists (the express frame nests one page for each wallet). A page can show two (an
 * express element and the payment element's strip): then `iframe` must select the express frame, because `page.frames()` lists
 * them in no fixed order.
 */
export async function walletFrame(page: Page, iframe?: string): Promise<Frame | undefined> {
  const frames = page
    .frames()
    .filter(
      (frame) =>
        frame.url().startsWith(`${WALLET_ORIGIN}/`) && frame.url().includes("/google-pay.html"),
    );
  if (iframe === undefined) {
    if (frames.length > 1)
      throw new Error("two Google Pay pages: pass the express frame's selector");
    return frames[0];
  }
  const [element] = await page.locator(iframe).elementHandles();
  const express = await element?.contentFrame();
  return frames.find((frame) => frame.parentFrame() === express);
}

/** The express frame nested in the merchant's mount element, and the Google Pay page nested in it. */
export const EXPRESS_IFRAME = "#express iframe";
/** `iframe` is the selector of the express frame: the express element's own, or the payment element's strip. */
export const expressFrame = (page: Page, iframe: string = EXPRESS_IFRAME): FrameLocator =>
  page.frameLocator(iframe);
const walletPage = (page: Page, iframe: string): FrameLocator =>
  expressFrame(page, iframe).frameLocator('iframe[src*="/google-pay.html"]');

/**
 * Clicks Google's button the way a customer does. The wallet page sits two cross-origin frames down and the playground page is long, so
 * the button starts below the fold. A frame that is off screen gets no animation frames, which Playwright's actionability checks wait
 * on, and its click scrolls and clicks before Chromium has told the nested frame where it now is: the click lands outside the frame and
 * the page never sees it (no pointer event at all, about 1 run in 15 under load). So the page is scrolled first, and the click waits for
 * the wallet page's own report that the button is on screen, which it gets only once the browser has told it its new position.
 */
export async function clickGoogleButton(
  page: Page,
  iframe: string = EXPRESS_IFRAME,
): Promise<void> {
  await page.locator(iframe).scrollIntoViewIfNeeded();
  const button = walletPage(page, iframe).getByRole("button", { name: "Fake Google Pay" });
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
export async function fakeCalls(page: Page, iframe?: string): Promise<FakeCall[]> {
  const frame = await walletFrame(page, iframe);
  try {
    return (await frame?.evaluate(() => window.__fakeGoogle?.calls ?? [])) ?? [];
  } catch {
    // The page navigated while the poll ran.
    return [];
  }
}

/** Answers the open sheet the way Google does once the customer pays. */
export async function authorizeSheet(
  page: Page,
  iframe?: string,
): Promise<{ transactionState: string }> {
  const frame = await walletFrame(page, iframe);
  if (frame === undefined) throw new Error("the wallet page is not there");
  return (await frame.evaluate(() => window.__fakeGoogle?.authorize())) ?? { transactionState: "" };
}

/** Closes the open sheet the way a customer's cancel does. */
export async function cancelSheet(page: Page, iframe?: string): Promise<void> {
  const frame = await walletFrame(page, iframe);
  await frame?.evaluate(() => {
    window.__fakeGoogle?.cancel();
  });
}

/** Whether the wallet page keeps its button off (`inert`): the page's own flow, or the controller's busy push. */
export async function isButtonInert(page: Page): Promise<boolean> {
  const frame = await walletFrame(page);
  try {
    return (await frame?.evaluate(() => document.querySelector("[inert]") !== null)) ?? false;
  } catch {
    // The page navigated while the poll ran.
    return false;
  }
}

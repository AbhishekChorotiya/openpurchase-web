// A fake `ApplePaySession` installed in the Apple Pay wallet page (the wallet origin, nested two frames under the merchant page) by an
// init script, so a spec can see how the SDK drives Apple. Playwright's WebKit has no Apple Pay.
// What it proves: `begin()` ran synchronously inside the click handler (`beganInHandler`), the sheet's request, what the page
// answered to each Apple event. What it does NOT prove: Safari's own user gesture rules, domain validation or a real sheet; the
// device tests of the owner's plan do. `userActivation` only shows the click was a real one.
import { type Frame, type FrameLocator, type Page } from "@playwright/test";

import { EXPRESS_IFRAME, SENTINEL, WALLET_ORIGIN } from "./fake-google-pay.js";

export interface AppleCall {
  readonly version: number;
  readonly inHandler: boolean;
  readonly beganInHandler: boolean;
  readonly userActivation: boolean;
  readonly request: {
    readonly countryCode: string;
    readonly total: { readonly label: string; readonly amount: string };
    readonly lineItems: readonly { readonly label: string; readonly amount: string }[];
    readonly supportedNetworks: readonly string[];
    readonly requiredBillingContactFields?: readonly string[];
    readonly requiredShippingContactFields?: readonly string[];
  };
  /** What the page handed `completeMerchantValidation`. */
  readonly validations: readonly Record<string, unknown>[];
  readonly aborted: boolean;
  /** What the page handed `completePayment`. */
  readonly completions: readonly {
    readonly status: number;
    readonly errors: readonly { readonly code: string; readonly message: string }[];
  }[];
}

declare global {
  interface Window {
    /** Absent until the Apple Pay page loads the fake. */
    __fakeApple?: {
      calls: AppleCall[];
      /** The customer pays: resolves with what the page answered to the sheet. */
      authorize(): Promise<AppleCall["completions"][number]>;
      /** The customer closes the sheet. */
      cancel(): void;
    };
  }
}

/** What Safari hands `onpaymentauthorized`, with values only the customer's wallet holds. */
export const APPLE_PAYMENT_DATA = { version: "EC_v1", data: SENTINEL.token, signature: "sig" };

const FAKE_APPLE = `(() => {
  if (!location.pathname.endsWith("/apple-pay.html")) return;
  const sentinel = ${JSON.stringify(SENTINEL)};
  const contact = { givenName: "Sentinel", familyName: "Customer", addressLines: [sentinel.street], locality: "Berlin", administrativeArea: "BE", postalCode: "10115", countryCode: "de" };
  const payment = {
    token: {
      paymentData: ${JSON.stringify(APPLE_PAYMENT_DATA)},
      paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit", paymentPass: { primaryAccountNumberSuffix: "1111" } },
      transactionIdentifier: "txn_SENTINEL_1",
    },
    billingContact: contact,
    shippingContact: { ...contact, emailAddress: sentinel.email, phoneNumber: sentinel.phone },
  };
  // True only while a click listener of this page is running, like the Google fake's wrapped button: a \`begin()\` that waited for
  // anything (a promise, a timer, a message) sees it cleared.
  let inClick = false;
  const addListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (type !== "click" || typeof listener !== "function") return addListener.call(this, type, listener, options);
    return addListener.call(this, type, function (...args) {
      inClick = true;
      try { return listener.apply(this, args); } finally { inClick = false; }
    }, options);
  };
  const fake = { calls: [], authorize: () => Promise.resolve({ status: -1, errors: [] }), cancel() {} };
  window.__fakeApple = fake;
  let open;
  class ApplePayError {
    constructor(code, field, message) { this.code = code; this.field = field; this.message = message; }
  }
  class ApplePaySession {
    static STATUS_SUCCESS = 0;
    static STATUS_FAILURE = 1;
    static canMakePayments() { return true; }
    static supportsVersion(version) { return version <= 14; }
    constructor(version, request) {
      this.record = {
        version, inHandler: inClick, beganInHandler: false, userActivation: navigator.userActivation.isActive,
        request: JSON.parse(JSON.stringify(request)), validations: [], aborted: false, completions: [],
      };
      fake.calls.push(this.record);
      open = this;
    }
    begin() {
      this.record.beganInHandler = inClick;
      Promise.resolve().then(() => this.onvalidatemerchant?.({ validationURL: "https://apple-pay-gateway.invalid/startSession" }));
    }
    abort() { this.record.aborted = true; }
    completeMerchantValidation(session) { this.record.validations.push(JSON.parse(JSON.stringify(session))); }
    completePayment(result) {
      const completion = { status: result.status, errors: (result.errors ?? []).map((error) => ({ code: error.code, message: error.message })) };
      this.record.completions.push(completion);
      this.completed?.(completion);
    }
  }
  fake.authorize = () => new Promise((resolve) => {
    open.completed = resolve;
    open.onpaymentauthorized({ payment });
  });
  fake.cancel = () => { open.oncancel?.(); };
  window.ApplePaySession = ApplePaySession;
  window.ApplePayError = ApplePayError;
})();`;

/** Installs the fake in the Apple Pay page of every document this page loads. */
export async function installFakeApplePay(page: Page): Promise<void> {
  await page.addInitScript(FAKE_APPLE);
}

/** The Apple Pay wallet page's frame, once it exists. */
const appleFrame = (page: Page): Frame | undefined =>
  page
    .frames()
    .find(
      (frame) =>
        frame.url().startsWith(`${WALLET_ORIGIN}/`) && frame.url().includes("/apple-pay.html"),
    );

/** The Apple Pay page nested in the express frame (`iframe` selects it, as for `expressFrame`). */
export const applePage = (page: Page, iframe: string = EXPRESS_IFRAME): FrameLocator =>
  page.frameLocator(iframe).frameLocator('iframe[src*="/apple-pay.html"]');

/** What the fake recorded in the Apple Pay page; empty while the page is not there. */
export async function appleCalls(page: Page): Promise<AppleCall[]> {
  try {
    return (await appleFrame(page)?.evaluate(() => window.__fakeApple?.calls ?? [])) ?? [];
  } catch {
    // The page navigated while the poll ran.
    return [];
  }
}

/** The customer pays; resolves with what the page answered to the sheet. */
export async function authorizeApple(page: Page): Promise<AppleCall["completions"][number]> {
  const frame = appleFrame(page);
  if (frame === undefined) throw new Error("the Apple Pay page is not there");
  return frame.evaluate(async () => {
    if (window.__fakeApple === undefined) throw new Error("the fake is not installed");
    return window.__fakeApple.authorize();
  });
}

/** The customer closes the sheet. */
export async function cancelApple(page: Page): Promise<void> {
  await appleFrame(page)?.evaluate(() => {
    window.__fakeApple?.cancel();
  });
}

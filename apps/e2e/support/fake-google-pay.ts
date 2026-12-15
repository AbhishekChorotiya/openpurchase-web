// A fake Google `pay.js` served for the real URL (no allowlist special case in the SDK), so a spec can see how the SDK calls Google:
// whether `loadPaymentData` ran inside the click handler (`inHandler`; `userActivation` only shows the click was a real one), and what the host answered to the authorization.
import { type Page } from "@playwright/test";

/** Strings only the customer's wallet holds; none may reach the merchant page, an event or the console. */
export const SENTINEL = {
  token: "tok_SENTINEL_9f3a",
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
      info: { cardNetwork: "VISA", cardDetails: "1111", billingAddress: address },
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

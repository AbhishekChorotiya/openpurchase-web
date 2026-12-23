// The payment element's wallet strip: the express frame the loader mounts above the payment frame in the same mount element. The
// wallet helpers (`clickGoogleButton`, `applePage`) take its selector; the strip's events are the playground's `#payment-wallet-events`.
import type { Page } from "@playwright/test";

import { routeFakeGooglePay } from "./fake-google-pay.js";
import { routeFakePaypal } from "./fake-paypal.js";
import { startPayment } from "./payment-element.js";
import type { StartOptions } from "./playground.js";

/** The strip's frame inside the payment element's mount element. */
export const STRIP_IFRAME = '#payment iframe[src*="/express.html"]';

/** The wallet events the playground logs for the payment element (`walletsready`, `walletclick`, `walletcancel`, `walletapprove`). */
export const walletEvents = (page: Page) => page.locator("#payment-wallet-events");

/** Starts the payment element on the scenario with the wallet options given (tabs layout), with Google Pay's and PayPal's scripts faked. */
export async function startStrip(
  page: Page,
  walletOptions: Readonly<Record<string, unknown>> = {},
  options: Partial<StartOptions> = {},
): Promise<void> {
  await routeFakeGooglePay(page);
  await routeFakePaypal(page);
  // The `payment-element` scenario's wallet session tokens carry its own recorded total (10.00 EUR): a wallet whose sheet total differs from the charge is unavailable.
  await startPayment(page, "tabs", {
    charge: { amount: 1000, currency: "EUR" },
    ...options,
    paymentOptions: { ...walletOptions, ...options.paymentOptions },
  });
}

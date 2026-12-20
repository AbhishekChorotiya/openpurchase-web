// Driving the elements checkout of the two examples (the address element, the payment element, a layout select and
// Pay). Frames are found by the attribute React puts on their wrappers; every wait is on an element state, a request
// count or a URL, never on time.
import { expect, type FrameLocator, type Page } from "@playwright/test";

import { fillAddress } from "./billing.js";
import { routeFakeGooglePay } from "./fake-google-pay.js";
import { routeFakePaypal } from "./fake-paypal.js";
import type { Layout } from "./payment-element.js";

export const exampleAddress = (page: Page): FrameLocator =>
  page.frameLocator('[data-op-element="address"] iframe');

export const examplePayment = (page: Page): FrameLocator =>
  page.frameLocator('[data-op-element="payment"] iframe[src*="/payment.html"]');

/** The express checkout element's frame (Google Pay and Apple Pay in the examples) and the payment element's wallet strip (PayPal). */
export const EXAMPLE_EXPRESS_IFRAME =
  '[data-op-element="expressCheckout"] iframe[src*="/express.html"]';
const EXAMPLE_STRIP_IFRAME = '[data-op-element="payment"] iframe[src*="/express.html"]';

/** Serves the fake Google Pay and PayPal scripts, so the wallet buttons render without the vendors' hosts. */
export async function routeExampleWallets(page: Page): Promise<void> {
  await routeFakeGooglePay(page);
  await routeFakePaypal(page);
}

/** Google's fake button, in the wallet page nested in the express element's frame. */
const exampleGoogleButton = (page: Page) =>
  page
    .frameLocator(EXAMPLE_EXPRESS_IFRAME)
    .frameLocator('iframe[src*="/google-pay.html"]')
    .getByRole("button", { name: "Fake Google Pay" });

/**
 * Waits until both wallet frames show their button. They grow from 0 px when their wallets answer, which moves everything
 * below them (Pay included): a click aimed before that can land on a wallet button.
 */
export async function walletsShown(page: Page): Promise<void> {
  await expect(exampleGoogleButton(page)).toBeVisible();
  await expect(page.locator(EXAMPLE_STRIP_IFRAME)).toBeVisible();
}

/**
 * Scrolls the payment frame into view. With the wallet buttons above it, its method chooser can start below the fold, and a
 * frame that is off screen gets no animation frames, which Playwright's actionability checks wait on (see `clickGoogleButton`).
 */
export async function showPaymentElement(page: Page): Promise<void> {
  await page
    .locator('[data-op-element="payment"] iframe[src*="/payment.html"]')
    .scrollIntoViewIfNeeded();
}

/** The control that chooses a method in each layout. */
const CHOOSER_ROLE = { tabs: "tab", accordion: "button", list: "radio" } as const;

/** Switches the layout and waits until the new payment frame shows the chooser of that layout. */
export async function chooseLayout(page: Page, layout: Layout): Promise<void> {
  await page.getByLabel("Layout").selectOption(layout);
  await expect(
    examplePayment(page).getByRole(CHOOSER_ROLE[layout], { name: "Card", exact: true }),
  ).toBeVisible();
}

/** The layouts a test walks through, starting from the page's own default (`tabs`) and ending on it. */
export const LAYOUT_WALK: readonly Layout[] = ["list", "accordion", "tabs"];

const BILLING = {
  "billing.address.first_name": "Ada",
  "billing.address.last_name": "Lovelace",
  email: "ada@example.com",
  "billing.address.line1": "1 Main St",
  "billing.address.line2": "Apt 1",
  "billing.address.city": "San Francisco",
  "billing.address.country": "US",
  "billing.address.zip": "94105",
};

/** Fills the address element until it reports complete (the state follows its country). */
export async function fillExampleAddress(page: Page): Promise<void> {
  const frame = exampleAddress(page);
  await fillAddress(frame, BILLING);
  await fillAddress(frame, { "billing.address.state": "CA" });
}

/** What the page's `element-state` line says once both elements report. */
export const elementState = (page: Page) => page.getByTestId("element-state");

/** The mock's redirect page: approve, which sends the customer back to the example's /return. */
export async function followMockRedirect(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Approve payment" }).click();
}

/** Counts the requests whose path ends with `suffix` (a frame page or the loader script), whoever sent them. */
export function countRequests(page: Page, suffix: string): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(suffix)) count += 1;
  });
  return () => count;
}

/**
 * Console errors printed by the page's own scripts (those served from `origin`). The SDK frames' messages arrive through
 * the same event and are left out: this watches what React reports about the page, hydration included.
 */
export function watchHostConsoleErrors(page: Page, origin: string): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.location().url.startsWith(origin)) {
      errors.push(message.text());
    }
  });
  return errors;
}

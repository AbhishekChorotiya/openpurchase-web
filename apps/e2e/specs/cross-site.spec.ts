// The merchant page on another site than the SDK origin (localhost) and the wallet origin (127.0.0.1), as in production; every other
// spec has the merchant page on the SDK's site, so the frames share its process and its timing. The page is the playground, answered
// for an https origin: the wallet pages' `frame-ancestors` takes any https merchant, so no policy is widened for this.
import type { Locator } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { fillMethod, startPayment } from "../support/payment-element.js";
import {
  acsFrame,
  cardFrame,
  confirmResult,
  paymentFrame,
  PLAYGROUND,
  startSession,
} from "../support/playground.js";

const MERCHANT = "https://merchant.localhost";

// `channel`: the default headless shell keeps the SDK frames in the page's process; this Chromium gives another site's frames their
// own. The card case checks it, so that a change of browser cannot leave these cases proving nothing.
// The permission: Chromium asks before a page it did not load from this machine reaches a server on it.
test.use({ channel: "chromium", permissions: ["local-network-access"] });

test.beforeEach(async ({ page }) => {
  await page.route(`${MERCHANT}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: `${PLAYGROUND}${pathname}${search}` });
    await route.fulfill({ response });
  });
});

// Across processes, a synthetic mouse click sent right after Playwright scrolled, or into a frame that just appeared, can be routed to
// the wrong document and be lost. A key goes to the focused button, so the buttons here are pressed, not clicked.
const press = (button: Locator): Promise<void> => button.press("Enter");

test("a card pays", async ({ page }) => {
  await startSession(page, { origin: MERCHANT, scenario: "cards" });
  await fillCombinedCard(cardFrame(page));
  const element = page.frame({ url: /\/element\.html/ });
  if (element === null) throw new Error("no card frame");
  // Throws for a frame that shares its parent's process.
  await page.context().newCDPSession(element);
  await press(page.locator("#pay"));
  await expect(confirmResult(page)).toContainText('"status": "succeeded"');
});

test("the payment element pays", async ({ page }) => {
  await startPayment(page, "tabs", { origin: MERCHANT });
  const frame = paymentFrame(page);
  await fillMethod(frame);
  await fillCombinedCard(frame);
  await press(page.locator("#pay-payment"));
  await expect(confirmResult(page)).toContainText('"status": "succeeded"');
});

test("a 3DS challenge completes", async ({ page }) => {
  await startSession(page, { origin: MERCHANT, scenario: "three-ds-invoke-challenge" });
  await fillCombinedCard(cardFrame(page));
  await press(page.locator("#pay"));
  await press(acsFrame(page).getByRole("button", { name: "Complete" }));
  await expect(confirmResult(page)).toContainText('"status": "succeeded"');
});

test("the wallet pages load", async ({ page }) => {
  await startSession(page, { origin: MERCHANT, scenario: "cards", express: true });
  const events = page.locator("#express-events");
  await expect(events).toContainText('"google_pay"');
  await expect(events).toContainText('"paypal"');
});

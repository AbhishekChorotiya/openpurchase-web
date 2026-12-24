// A click on the merchant page reaches its button although the field that loses the focus shows its error and its frame
// grows: the loader gives the iframe the new height only after the press has ended (docs/07 "Focus"). Without that the
// button moves between mouse down and mouse up, and no click happens.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { startPayment } from "../support/payment-element.js";
import {
  addressFrame,
  cardFrame,
  confirmResult,
  PAYMENT_IFRAME,
  paymentFrame,
  startSession,
} from "../support/playground.js";
import { watchHostSight } from "../support/watch.js";

/** Leaves the focus in a field that shows an error when it loses it. */
async function leaveCardNumber(frame: ReturnType<typeof cardFrame>): Promise<void> {
  const number = frame.locator('input[name="cardnumber"]');
  await number.click();
  await number.pressSequentially("4242");
}

const ELEMENTS = [
  {
    name: "card element",
    iframe: "#card iframe",
    frame: cardFrame,
    pay: "#pay",
    async start(page: Page): Promise<void> {
      await startSession(page, { scenario: "cards" });
      await leaveCardNumber(cardFrame(page));
    },
  },
  {
    name: "payment element",
    iframe: PAYMENT_IFRAME,
    frame: paymentFrame,
    pay: "#pay-payment",
    async start(page: Page): Promise<void> {
      await startPayment(page, "tabs");
      await leaveCardNumber(paymentFrame(page));
    },
  },
  {
    name: "address element",
    iframe: 'iframe[title="Billing address"]',
    frame: addressFrame,
    pay: "#pay",
    async start(page: Page): Promise<void> {
      await startSession(page, { scenario: "billing-required", billingUi: "address" });
      await fillAddress(addressFrame(page), { "billing.address.country": "DE" });
      await addressFrame(page).locator('[name="billing.address.zip"]').click();
    },
  },
];

/** The heights the SDK frames have reported to the page. */
const reportedHeights = (received: readonly string[]): number[] =>
  received.flatMap((message) => {
    const [, height] = /"type":"element\.resize".*"height":(\d+)/.exec(message) ?? [];
    return height === undefined ? [] : [Number(height)];
  });

for (const element of ELEMENTS) {
  test(`a press on Pay is not lost when the ${element.name} shows an error`, async ({ page }) => {
    const sight = await watchHostSight(page);
    await element.start(page);
    const iframe = page.locator(element.iframe);
    const pay = page.locator(element.pay);
    await pay.scrollIntoViewIfNeeded();
    const height = await iframe.evaluate((node) => node.getBoundingClientRect().height);
    const box = await pay.boundingBox();
    if (box === null) throw new Error("no pay button");
    const before = reportedHeights((await sight()).received).length;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // The taller height has reached the loader while the button is still held down.
    await expect
      .poll(async () =>
        reportedHeights((await sight()).received)
          .slice(before)
          .some((next) => next > height),
      )
      .toBe(true);
    expect(await iframe.evaluate((node) => node.getBoundingClientRect().height)).toBe(height);
    expect(await pay.boundingBox()).toEqual(box);
    await page.mouse.up();

    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    await expect(element.frame(page).locator('[data-part="error-text"]').first()).toBeVisible();
    await expect
      .poll(() => iframe.evaluate((node) => node.getBoundingClientRect().height))
      .toBeGreaterThan(height);
  });
}

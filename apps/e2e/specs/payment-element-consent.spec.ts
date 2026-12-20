// The consent of the selection: the "save for later" checkbox (text per locale), and what the request carries.
import { type Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { confirmResult, paymentFrame } from "../support/playground.js";
import {
  at,
  choose,
  fillMethod,
  methodFormSettled,
  startPayment,
} from "../support/payment-element.js";
import { confirmBodies } from "../support/watch.js";

const MERCHANT = "sandboxtesterjp";
const start = (page: Page, options = {}) =>
  startPayment(page, "tabs", { scenario: "payment-element-saved", ...options });

const checkbox = (page: Page) => paymentFrame(page).locator("[data-part=checkbox]");

/**
 * Ticks the box with a real click on its row, which waits for the row to hold still (the checkbox input itself sits under the drawn box), and
 * returns once the box reads as checked.
 */
async function tick(page: Page): Promise<void> {
  await checkbox(page).click();
  await expect(checkbox(page).getByRole("checkbox")).toBeChecked();
}

/** Leaves the saved card for the new card form. */
async function useNewCard(
  page: Page,
  names = { other: "Use a different payment method", card: "Card" },
): Promise<void> {
  await paymentFrame(page).getByRole("button", { name: names.other }).click();
  await expect(paymentFrame(page).getByRole("tab", { name: names.card })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await methodFormSettled(paymentFrame(page));
}

test.describe("who is asked", () => {
  test("a customer's new card shows the checkbox with the merchant's name", async ({ page }) => {
    await start(page);
    await useNewCard(page);
    await expect(checkbox(page)).toBeVisible();
    await expect(checkbox(page).getByRole("checkbox")).toHaveAccessibleName(
      `Save this card for future payments to ${MERCHANT}`,
    );
  });

  test("a saved card, a guest and a redirect method are not asked", async ({ page }) => {
    await start(page);
    await expect(checkbox(page)).toHaveCount(0);
    await useNewCard(page);
    await choose(paymentFrame(page), "tabs", "Klarna");
    await expect(checkbox(page)).toHaveCount(0);

    await startPayment(page, "tabs");
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
    await expect(checkbox(page)).toHaveCount(0);
  });

  test("saveConsent: 'hidden' removes it", async ({ page }) => {
    await start(page, { paymentOptions: { saveConsent: "hidden" } });
    await useNewCard(page);
    await expect(checkbox(page)).toHaveCount(0);
  });

  test("the text follows the language", async ({ page }) => {
    await start(page, { locale: "ar" });
    await useNewCard(page, { other: "استخدام طريقة دفع أخرى", card: "بطاقة" });
    await expect(checkbox(page).getByRole("checkbox")).toHaveAccessibleName(
      `حفظ هذه البطاقة لمدفوعات مستقبلية إلى ${MERCHANT}`,
    );
  });
});

test.describe("what the request carries", () => {
  async function payNewCard(page: Page, isTicked: boolean): Promise<void> {
    await useNewCard(page);
    const frame = paymentFrame(page);
    await fillMethod(frame);
    await fillCombinedCard(frame);
    if (isTicked) {
      await tick(page);
      await expect(page.locator("#payment-events")).toContainText('"saveRequested": true');
    }
    await page.locator("#pay-payment").click();
  }

  test("a ticked box sends the acceptance, stamped when it was ticked", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page);
    const before = Date.now();
    await payNewCard(page, true);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    const [body] = confirms.bodies();
    const acceptedAt = Date.parse(String(at(body, "customer_acceptance.accepted_at")));
    expect(acceptedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(acceptedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test("an unticked box sends none", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page);
    await payNewCard(page, false);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    const [body] = confirms.bodies();
    expect(at(body, "customer_acceptance")).toBeUndefined();
  });

  test("the tick is cleared when the customer switches method", async ({ page }) => {
    await start(page);
    await useNewCard(page);
    const frame = paymentFrame(page);
    await tick(page);
    await expect(page.locator("#payment-events")).toContainText('"saveRequested": true');
    await choose(frame, "tabs", "Klarna");
    await choose(frame, "tabs", "Card");
    await expect(checkbox(page).getByRole("checkbox")).not.toBeChecked();
    await expect(page.locator("#payment-events")).toContainText('"saveRequested": false');
  });
});

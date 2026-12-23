// The payment element in each layout on the mock: the card and non-card methods through the redirect flow, all nine
// methods reachable, and the element's own options (order, include, exclude, readOnly, collapse, destroy).
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { confirmResult, PAYMENT_IFRAME, paymentFrame } from "../support/playground.js";
import {
  at,
  choose,
  fillMethod,
  LAYOUTS,
  METHODS,
  payAndReturn,
  startPayment,
  type MethodType,
} from "../support/payment-element.js";
import { confirmBodies } from "../support/watch.js";

const events = (page: Page) => page.locator("#payment-events");

/** Applies an `update()` patch to the payment element through the playground's element methods. */
async function update(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.locator("#element-target").selectOption("payment");
  await page.locator("#element-patch").fill(JSON.stringify(patch));
  await page.locator("#element-update").click();
}

for (const layout of LAYOUTS) {
  test.describe(`layout ${layout}`, () => {
    test("the card is the first selection and pays", async ({ page }) => {
      const confirms = confirmBodies(page);
      await startPayment(page, layout);
      const frame = paymentFrame(page);
      await expect(events(page)).toContainText('"type": "card"');
      await fillMethod(frame);
      await fillCombinedCard(frame);
      await page.locator("#pay-payment").click();
      await expect(confirmResult(page)).toContainText('"status": "succeeded"');
      const [body] = confirms.bodies();
      expect(at(body, "payment_method")).toBe("card");
      expect(at(body, "payment_method_data.card")).toBeDefined();
    });

    for (const type of ["ideal", "klarna", "paypal"] as const satisfies MethodType[]) {
      test(`${type} pays through the redirect`, async ({ page }) => {
        const confirms = confirmBodies(page);
        await startPayment(page, layout);
        await choose(paymentFrame(page), layout, METHODS[type]);
        await expect(events(page)).toContainText(`"type": "${type}"`);
        await payAndReturn(page);
        await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
        const [body] = confirms.bodies();
        expect(at(body, "payment_method_type")).toBe(type);
        expect(at(body, "payment_method_data.card")).toBeUndefined();
      });
    }

    test("all nine methods can be chosen", async ({ page }) => {
      await startPayment(page, layout);
      const frame = paymentFrame(page);
      for (const [type, label] of Object.entries(METHODS)) {
        await choose(frame, layout, label);
        await expect(events(page)).toContainText(`"type": "${type}"`);
        await expect(frame.locator("[data-part=help-text]")).toContainText(label);
      }
    });
  });
}

test.describe("collapse", () => {
  for (const layout of ["accordion", "list"] as const) {
    test(`${layout}: clears the selection and confirm is refused`, async ({ page }) => {
      const confirms = confirmBodies(page);
      await startPayment(page, layout);
      await expect(events(page)).toContainText('"type": "card"');
      await page.locator("#payment-collapse").click();
      await expect(events(page)).toContainText('"selected": null');
      await page.locator("#pay-payment").click();
      await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
      expect(confirms.count()).toBe(0);
    });
  }

  test("tabs: the selection stays", async ({ page }) => {
    await startPayment(page, "tabs");
    await choose(paymentFrame(page), "tabs", "PayPal");
    await expect(events(page)).toContainText('"type": "paypal"');
    await page.locator("#payment-collapse").click();
    await expect(paymentFrame(page).getByRole("tab", { name: "PayPal" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(events(page)).toContainText('"type": "paypal"');
  });
});

test.describe("options", () => {
  test("order, include and exclude apply live", async ({ page }) => {
    await startPayment(page, "tabs");
    const tabs = paymentFrame(page).getByRole("tab");
    await expect(tabs).toHaveCount(10);
    await update(page, { include: ["ideal", "eps", "paypal"], order: ["paypal"] });
    await expect(tabs).toHaveText(["PayPal", "EPS", "iDEAL"]);
    await update(page, { exclude: ["eps"] });
    await expect(tabs).toHaveText(["PayPal", "iDEAL"]);
    await update(page, { include: null, exclude: null, order: null });
    await expect(tabs).toHaveCount(10);
  });

  test("layout cannot be updated", async ({ page }) => {
    await startPayment(page, "tabs");
    await update(page, { layout: "list" });
    await expect(page.locator("#element-status")).toContainText('"code": "invalid_option"');
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
  });

  test("a single method shows its heading and no picker", async ({ page }) => {
    await startPayment(page, "list", { paymentOptions: { include: ["paypal"] } });
    const frame = paymentFrame(page);
    await expect(frame.getByRole("heading", { name: "Pay with PayPal" })).toBeVisible();
    await expect(frame.getByRole("radio")).toHaveCount(0);
  });

  test("no available method shows the empty state", async ({ page }) => {
    await startPayment(page, "tabs", {
      paymentOptions: { include: ["ideal"], exclude: ["ideal"] },
    });
    await expect(paymentFrame(page).getByText("No payment methods are available.")).toBeVisible();
  });

  test("readOnly shows the element and ignores input", async ({ page }) => {
    await startPayment(page, "tabs", { paymentOptions: { include: ["klarna"] } });
    const frame = paymentFrame(page);
    await expect(frame.locator('[name="email"]')).toBeEnabled();
    await update(page, { readOnly: true });
    await expect(frame.locator('[name="email"]')).toBeDisabled();
    await update(page, { readOnly: null });
    await expect(frame.locator('[name="email"]')).toBeEnabled();
  });

  test("destroy removes the frame", async ({ page }) => {
    await startPayment(page, "accordion");
    await expect(page.locator(PAYMENT_IFRAME)).toHaveCount(1);
    await page.locator("#destroy").click();
    await expect(page.locator("#payment iframe")).toHaveCount(0);
  });
});

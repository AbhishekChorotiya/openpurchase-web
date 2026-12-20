// session.handleNextAction() on the playground: a payment the merchant's server already confirmed, continued in the browser.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { acsFrame, confirmResult, overlayDialog, startSession } from "../support/playground.js";

const next = (page: Page) => page.locator("#next-action");

test.describe("handleNextAction", () => {
  test("a frictionless 3DS payment ends succeeded", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-frictionless", serverConfirm: true });
    await next(page).click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("a challenged 3DS payment succeeds after Complete in the ACS frame", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge", serverConfirm: true });
    await next(page).click();
    await expect(overlayDialog(page)).toBeVisible();
    await acsFrame(page).getByRole("button", { name: "Complete" }).click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    await expect(overlayDialog(page)).toBeHidden();
  });

  test("Escape dismisses the challenge: failed, authentication_cancelled", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge", serverConfirm: true });
    await next(page).click();
    await expect(acsFrame(page).getByRole("button", { name: "Complete" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirmResult(page)).toContainText('"status": "failed"');
    await expect(confirmResult(page)).toContainText("authentication_cancelled");
    await expect(overlayDialog(page)).toBeHidden();
  });

  test("destroy() during the challenge removes the overlay", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge", serverConfirm: true });
    await next(page).click();
    await expect(overlayDialog(page)).toBeVisible();
    // The modal overlay covers the page, so the click is dispatched to the button, as the merchant's own code would call destroy().
    await page.locator("#destroy").dispatchEvent("click");
    await expect(overlayDialog(page)).toBeHidden();
  });

  test("a redirect payment returns to the playground with a succeeded payment", async ({
    page,
  }) => {
    await startSession(page, { scenario: "three-ds", serverConfirm: true });
    await next(page).click();
    await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
    expect(new URL(page.url()).search).toBe("");
  });

  test("a payment that already succeeded resolves its result with no action", async ({ page }) => {
    await startSession(page, { scenario: "cards", serverConfirm: true });
    await next(page).click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    await expect(overlayDialog(page)).toBeHidden();
  });

  test("a payment nobody confirmed answers next_action_not_pending", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    await next(page).click();
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    await expect(confirmResult(page)).toContainText("next_action_not_pending");
  });
});

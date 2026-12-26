// The playground page against the mock backend: every next-action scenario, split fields, saved
// cards, and the locale and appearance options.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard, typeInto } from "../support/card.js";
import {
  acsFrame,
  cardFrame,
  confirmResult,
  overlayDialog,
  overlayFrame,
  PLAYGROUND,
  startSession,
  type MockScenario,
} from "../support/playground.js";
import { countSdkConfigRequests, polledIds, watchProblems } from "../support/watch.js";

const pay = async (page: Page): Promise<void> => {
  await page.locator("#pay").click();
};

test.describe("scenarios that finish on the page", () => {
  const succeeding: readonly MockScenario[] = [
    "cards",
    "ddc",
    "three-ds-invoke-frictionless",
    "hidden-iframe",
  ];
  for (const scenario of succeeding) {
    test(`${scenario} succeeds`, async ({ page }) => {
      await startSession(page, { scenario });
      await fillCombinedCard(cardFrame(page));
      await pay(page);
      await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    });
  }

  test("ddc-timeout ends unknown", async ({ page }) => {
    // The SDK reads the payment again with a backoff (8 attempts, about 35 s in all) before it gives up.
    test.setTimeout(100_000);
    await startSession(page, { scenario: "ddc-timeout" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "unknown"', { timeout: 60_000 });
    await expect(confirmResult(page)).toContainText("payment_outcome_unknown");
  });
});

test.describe("3DS challenge overlay", () => {
  test("three-ds-invoke-challenge succeeds after Complete in the ACS frame", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(overlayDialog(page)).toBeVisible();
    await acsFrame(page).getByRole("button", { name: "Complete" }).click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    await expect(overlayDialog(page)).toBeHidden();
  });

  test("three-ds-invoke-acs-poll ignores the rogue poll message", async ({ page }) => {
    const polled = polledIds(page);
    await startSession(page, { scenario: "three-ds-invoke-acs-poll" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    // The ACS page posts its rogue poll_status from an inline script, so a loaded document has posted it.
    const acs = acsFrame(page).locator("body");
    await expect.poll(() => acs.evaluate((body) => body.ownerDocument.readyState)).toBe("complete");
    expect(await acs.locator("script").textContent()).toContain("poll_rogue");
    await expect(overlayDialog(page)).toBeVisible();
    await expect(confirmResult(page)).not.toContainText('"status"');
    // The marker: Complete leads to the backend's page, whose poll_status is posted after the rogue one. The SDK takes the first
    // one it accepts, so a payment that succeeds with the rogue id never asked for means the rogue one was ignored.
    await acsFrame(page).getByRole("button", { name: "Complete" }).click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    expect(polled()).not.toContain("poll_rogue");
    // The watcher does see polls: the backend page's one.
    expect(polled()).not.toEqual([]);
  });

  test("Escape dismisses the challenge: failed, authentication_cancelled", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(acsFrame(page).getByRole("button", { name: "Complete" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirmResult(page)).toContainText('"status": "failed"');
    await expect(confirmResult(page)).toContainText("authentication_cancelled");
    await expect(overlayDialog(page)).toBeHidden();
  });

  for (const scenario of ["iframe-redirect", "redirect-inside-popup"] as const) {
    test(`${scenario} shows the redirect page in the overlay`, async ({ page }) => {
      const framedPages: string[] = [];
      page.on("framenavigated", (frame) => {
        if (frame.parentFrame() !== null) framedPages.push(new URL(frame.url()).pathname);
      });
      await startSession(page, { scenario });
      await fillCombinedCard(cardFrame(page));
      await pay(page);
      await expect(confirmResult(page)).toContainText('"status": "succeeded"');
      expect(framedPages).toContain("/mock-redirect-frame");
      await expect(overlayFrame(page).getByRole("dialog")).toBeHidden();
    });
  }
});

test.describe("redirects that leave the page", () => {
  for (const scenario of ["three-ds", "ddc-required"] as const) {
    test(`${scenario} returns to the playground with a succeeded payment`, async ({ page }) => {
      await startSession(page, { scenario });
      await fillCombinedCard(cardFrame(page));
      await pay(page);
      await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
      // The query carries the client secret; the page drops it.
      expect(new URL(page.url()).search).toBe("");
    });
  }
});

// E2 (the SDK config) never blocks the session and never reaches the merchant as an error.
test.describe("SDK config (E2)", () => {
  test("sdk-config-error: the session starts and the card still pays", async ({ page }) => {
    const configCount = countSdkConfigRequests(page);
    const problems = await watchProblems(page);
    await startSession(page, { scenario: "sdk-config-error" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    // Never blocked: no field config, no billing inputs.
    await expect(page.locator("[data-field]")).toHaveCount(0);
    // Failed attempts are retried a few times. The 500 shows as a console resource error, so none is asserted.
    await expect.poll(configCount).toBeGreaterThanOrEqual(1);
    expect(configCount()).toBeLessThanOrEqual(3);
    expect(problems.pageErrors).toEqual([]);
  });

  test("sdk-config-malformed: the card still pays", async ({ page }) => {
    const problems = await watchProblems(page);
    await startSession(page, { scenario: "sdk-config-malformed" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    await expect(page.locator("[data-field]")).toHaveCount(0);
    expect(problems.pageErrors).toEqual([]);
  });

  test("sdk-config-slow: the form is usable before the config answers, then pays", async ({
    page,
  }) => {
    const configCount = countSdkConfigRequests(page);
    let configAnswers = 0;
    page.on("response", (response) => {
      if (new URL(response.url()).pathname.endsWith("/sdk_config.json")) configAnswers += 1;
    });
    await startSession(page, { scenario: "sdk-config-slow" });
    // The mock holds E2 for 3 s; the session is ready (the pay section is shown) well before.
    await expect(cardFrame(page).locator('input[name="cardnumber"]')).toBeVisible();
    expect(configCount()).toBe(1);
    expect(configAnswers).toBe(0);
    // The billing section fills in once E2 lands (the schema call waits for it).
    await expect(page.locator('[data-field="billing.address.first_name"]')).toBeVisible({
      timeout: 10_000,
    });
    expect(configAnswers).toBe(1);
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });
});

test.describe("card modes", () => {
  test("split fields pay", async ({ page }) => {
    await startSession(page, { scenario: "cards", mode: "split" });
    await typeInto(page.frameLocator("#split-name iframe"), "ccname", "Test Customer");
    await typeInto(page.frameLocator("#split-number iframe"), "cardnumber", "4242424242424242");
    await typeInto(page.frameLocator("#split-expiry iframe"), "exp-date", "1230");
    await typeInto(page.frameLocator("#split-cvc iframe"), "cvc", "123");
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("a saved card with its CVC pays", async ({ page }) => {
    await startSession(page, { scenario: "customer", mode: "saved" });
    await expect(page.locator("#saved-list input[type=radio]").first()).toBeChecked();
    await typeInto(page.frameLocator("#saved-cvc-field iframe"), "cvc", "123");
    await page.locator("#pay-saved").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });
});

test.describe("locale and appearance", () => {
  test("ar sets lang and dir on the element frame; card inputs stay ltr", async ({ page }) => {
    await startSession(page, {
      scenario: "cards",
      locale: "ar",
      appearance: JSON.stringify({ parts: { label: { fontWeight: 600 } } }),
    });
    const frame = cardFrame(page);
    await expect(frame.locator("html")).toHaveAttribute("lang", "ar");
    await expect(frame.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(frame.locator('input[name="cardnumber"]')).toHaveAttribute("dir", "ltr");
    await expect(frame.locator('input[name="cvc"]')).toHaveAttribute("dir", "ltr");
  });

  test("the card number input never has a value attribute", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    const number = cardFrame(page).locator('input[name="cardnumber"]');
    await typeInto(cardFrame(page), "cardnumber", "4242424242424242");
    // The mask shows the digits as the property; the attribute must stay absent.
    await expect(number).toHaveValue("4242 4242 4242 4242");
    expect(await number.evaluate((input) => input.hasAttribute("value"))).toBe(false);
  });
});

test("the playground serves the page", async ({ page }) => {
  await page.goto(PLAYGROUND);
  await expect(page.getByRole("heading", { name: "OpenPurchase playground" })).toBeVisible();
});

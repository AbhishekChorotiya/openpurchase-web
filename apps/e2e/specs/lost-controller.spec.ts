// A merchant page that replaces or moves <body> takes the SDK's hidden frame with it, which cannot be restored (docs/05 §9):
// its calls settle at once, the session ends, and a new one works. Every timeout behind these calls is longer than the test's.
import type { Page, Route } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { cardFrame, confirmResult, overlayDialog, startSession } from "../support/playground.js";
import { confirmBodies } from "../support/watch.js";

type Loss = "replaces <body>" | "moves <body>'s content" | "removes the hidden frame";
const LOSSES: readonly Loss[] = [
  "replaces <body>",
  "moves <body>'s content",
  "removes the hidden frame",
];

/** What the page does to itself; the playground's own nodes and listeners stay. */
const lose = (page: Page, how: Loss): Promise<void> =>
  page.evaluate((way) => {
    if (way === "removes the hidden frame") {
      document.querySelector('iframe[name^="op-ctl-"]')?.remove();
      return;
    }
    const box = document.createElement(way === "replaces <body>" ? "body" : "div");
    box.append(...document.body.childNodes);
    if (way === "replaces <body>") document.body.replaceWith(box);
    else document.body.append(box);
  }, how);

const state = (page: Page) => page.locator("#session-state");
const sdkFrames = (page: Page) => page.locator('iframe[name^="op-"]');

/** Holds every request that matches, unanswered, and says how many there are. */
async function holdRequests(page: Page, url: string): Promise<() => number> {
  const held: Route[] = [];
  await page.route(url, (route) => {
    held.push(route);
  });
  return () => held.length;
}

/** A new session on the same page and payment, paid with the card. */
async function startAgainAndPay(page: Page): Promise<void> {
  await page.getByRole("button", { name: "initPaymentSession()" }).click();
  await expect(state(page)).toHaveText("ready");
  await fillCombinedCard(cardFrame(page));
  await page.locator("#pay").click();
  await expect(confirmResult(page)).toContainText('"status": "succeeded"');
}

test.describe("a lost controller frame", () => {
  for (const how of LOSSES) {
    test(`ends the session when the page ${how}, and a new one pays`, async ({ page }) => {
      await startSession(page, { scenario: "cards" });
      await fillCombinedCard(cardFrame(page));
      await lose(page, how);
      await expect(state(page)).toHaveText("destroyed");
      await expect(page.locator("#session-events")).toContainText('"code":"internal_error"');
      await expect(sdkFrames(page)).toHaveCount(0);
      await page.locator("#pay").click();
      await expect(confirmResult(page)).toContainText("IntegrationError session_destroyed");
      await startAgainAndPay(page);
    });
  }

  test("settles a confirm in flight as unknown and sends nothing again", async ({ page }) => {
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards" });
    const held = await holdRequests(page, "**/payments/*/confirm");
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect.poll(held).toBe(1);
    await lose(page, "replaces <body>");
    await expect(confirmResult(page)).toContainText('"status": "unknown"');
    await expect(confirmResult(page)).toContainText('"code": "payment_outcome_unknown"');
    // `error` must not say to try again while the payment may be on its way.
    await expect(page.locator("#session-events")).toContainText('"code":"payment_outcome_unknown"');
    expect(confirms.count()).toBe(1);
  });

  test("removes the 3DS overlay, gives the page its scroll back and settles as unknown", async ({
    page,
  }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge" });
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect(overlayDialog(page)).toBeVisible();
    await lose(page, "replaces <body>");
    await expect(confirmResult(page)).toContainText('"status": "unknown"');
    await expect(page.locator("dialog")).toHaveCount(0);
    await expect(sdkFrames(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  });

  test("rejects initPaymentSession() while it loads", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    const held = await holdRequests(page, "**/payments/*/client*");
    await page.getByRole("button", { name: "initPaymentSession()" }).click();
    await expect.poll(held).toBe(1);
    await lose(page, "moves <body>'s content");
    await expect(page.locator("#output")).toContainText('"code": "internal_error"');
    await expect(sdkFrames(page)).toHaveCount(0);
    await page.unroute("**/payments/*/client*");
    await startAgainAndPay(page);
  });
});

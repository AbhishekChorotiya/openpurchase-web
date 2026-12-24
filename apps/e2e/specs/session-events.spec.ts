// Session reactivity on the playground: subscribe(), getSnapshot(), statuschange, expire,
// paymentmethodschange and destroy().
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { cardFrame, confirmResult, startSession } from "../support/playground.js";
import { initSession, sessionReady } from "../support/tokenize.js";

const events = (page: Page) => page.locator("#session-events");
const state = (page: Page) => page.locator("#session-state");

const subscribeCalls = async (page: Page): Promise<number> =>
  ((await events(page).textContent()) ?? "")
    .split("\n")
    .filter((line) => line.startsWith("subscribe")).length;

test.describe("session events", () => {
  test("a successful pay fires statuschange and ends completed", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    await expect(state(page)).toHaveText("ready");
    // No event at init.
    await expect(events(page)).toHaveText("");
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    await expect
      .poll(async () => events(page).textContent())
      .toContain('statuschange {"status":"succeeded","previous":"requires_payment_method"}');
    await expect(state(page)).toHaveText("completed");
    expect(await subscribeCalls(page)).toBeGreaterThanOrEqual(1);
  });

  test("a session past its expiry fires expire and confirm() returns expired", async ({ page }) => {
    test.setTimeout(60_000);
    // The expiry timer runs in the engine: a 6 s session expires while the page waits.
    await startSession(page, { scenario: "cards", sessionExpiry: 6 });
    await expect(events(page)).toContainText("expire", { timeout: 20_000 });
    await expect(state(page)).toHaveText("expired");
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "expired"');
  });

  test("refresh() produces a new snapshot for subscribers", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    const before = await subscribeCalls(page);
    await page.locator("#refresh").click();
    await expect.poll(() => subscribeCalls(page)).toBeGreaterThan(before);
  });

  test("destroy() notifies once with destroyed and nothing after", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    await page.locator("#destroy").click();
    await expect(state(page)).toHaveText("destroyed");
    const settled = await events(page).textContent();
    // The marker: a payment-method session started after destroy(), which has its own panel. It is ready only once its new frame has
    // loaded, called the backend and answered the page, so a late notification of the destroyed session would be in the log by then.
    await page.locator("#pm-create").click();
    await expect(page.locator("#pm-form [name=sdkAuthorization]")).not.toHaveValue("");
    await initSession(page);
    await sessionReady(page);
    expect(await events(page).textContent()).toBe(settled);
    expect(settled).toContain('subscribe {"state":"destroyed"}');
  });
});

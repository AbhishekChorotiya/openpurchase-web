// The express checkout element with Google Pay, step 2c. The mock's confirm checks the wire shape only, so these specs
// prove how the SDK drives Google (a fake pay.js on the real URL) and what it sends, not that a connector accepts a token.
import { type Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { type FakeCall, routeFakeGooglePay, SENTINEL } from "../support/fake-google-pay.js";
import { confirmResult, startSession } from "../support/playground.js";
import { confirmBodies, watchHostSight } from "../support/watch.js";

const expressEvents = (page: Page) => page.locator("#express-events");
const events = (page: Page) => page.locator("#session-events");

/** Clicks the middle of the wallet button; it sits in a closed shadow root, so no locator reaches it. */
async function clickWalletButton(page: Page): Promise<void> {
  const element = page.locator("#express > div");
  await element.scrollIntoViewIfNeeded();
  // The height arrives in its own message after `ready`, so wait for the button to have its box.
  await expect
    .poll(async () => (await element.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(40);
  const box = await element.boundingBox();
  if (box === null) throw new Error("the express element has no box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

const calls = (page: Page): Promise<FakeCall[]> =>
  page.evaluate(() => window.__fakeGoogle?.calls ?? []);

test.describe("express checkout with Google Pay (mock confirm checks shape only)", () => {
  test("opens the sheet inside the click and pays: connector in the confirm body, total equals the net total, no contact leaves the SDK", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: true });
    await expect(expressEvents(page)).toContainText('"google_pay"');

    await clickWalletButton(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    const [call] = await calls(page);
    expect(call?.inHandler).toBe(true);
    expect(call?.userActivation).toBe(true);
    // The mock payment is 65.40 and carries no shipping or tax.
    expect(call?.request.transactionInfo.totalPrice).toBe("65.40");

    const reply = await page.evaluate(() => window.__fakeGoogle?.authorize());
    expect(reply).toEqual({ transactionState: "SUCCESS" });
    await expect
      .poll(async () => events(page).textContent())
      .toContain('statuschange {"status":"succeeded"');
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method: "wallet",
      payment_method_type: "google_pay",
      connector: ["stripe"],
    });

    const seen = await sight();
    const everything = [
      ...seen.received,
      ...seen.logs,
      ...seen.urlTexts,
      seen.pageText,
      (await events(page).textContent()) ?? "",
      (await expressEvents(page).textContent()) ?? "",
      (await confirmResult(page).textContent()) ?? "",
    ].join("\n");
    for (const value of [
      SENTINEL.token,
      SENTINEL.email,
      SENTINEL.name,
      SENTINEL.street,
      SENTINEL.phone,
    ]) {
      expect(everything).not.toContain(value);
    }
  });

  test("a shipping wallet scenario charges the net total with display items that add up", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    await startSession(page, { scenario: "wallet-shipping", express: true });
    await expect(expressEvents(page)).toContainText('"google_pay"');
    await clickWalletButton(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    const [call] = await calls(page);
    expect(call?.request.shippingAddressRequired).toBe(true);
    const { totalPrice, displayItems } = call?.request.transactionInfo ?? {
      totalPrice: "",
      displayItems: [],
    };
    // 65.40 amount plus 5.00 shipping.
    expect(totalPrice).toBe("70.40");
    const cents = (price: string): number => Math.round(Number(price) * 100);
    expect(displayItems.reduce((sum, item) => sum + cents(item.price), 0)).toBe(cents(totalPrice));
  });

  test("a surcharge the sheet cannot show leaves no wallet and opens nothing", async ({ page }) => {
    await routeFakeGooglePay(page);
    await startSession(page, { scenario: "wallet-surcharge", express: true });
    await expect(expressEvents(page)).toContainText('"wallets": []');
    expect(await calls(page)).toEqual([]);
  });

  test("cancel returns the session to ready and a retry opens the sheet again; a card confirm is refused meanwhile", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    await startSession(page, { scenario: "cards", express: true });
    await expect(expressEvents(page)).toContainText('"google_pay"');
    const confirms = confirmBodies(page);

    await clickWalletButton(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    // The controller learns of the click over another link than the merchant's confirm: retry until the lock is closed.
    // The card is empty, so a confirm that arrives early is refused by validation and sends nothing.
    await expect(async () => {
      await page.locator("#pay").click();
      await expect(confirmResult(page)).toContainText("flow_in_progress", { timeout: 2_000 });
    }).toPass();

    await page.evaluate(() => {
      window.__fakeGoogle?.cancel();
    });
    // The lock is open again: the same confirm now reaches validation instead of `flow_in_progress`.
    await expect(async () => {
      await page.locator("#pay").click();
      await expect(confirmResult(page)).not.toContainText("flow_in_progress", { timeout: 2_000 });
    }).toPass();
    await clickWalletButton(page);
    await expect.poll(async () => (await calls(page)).length).toBe(2);
    expect(confirms.count()).toBe(0);
  });
});

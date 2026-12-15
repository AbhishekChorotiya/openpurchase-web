// The express checkout element, step 2a: no wallet runtime yet, so it mounts into the merchant's DOM (no iframe),
// loads the wallet host from the SDK origin and reports `ready` with an empty wallet list.
import { expect, test } from "../support/csp-guard.js";

import { cardFrame, startSession } from "../support/playground.js";

test.describe("express checkout element", () => {
  test("mounts in the page, loads wallet-host.js and reports ready with no wallets", async ({
    page,
  }) => {
    const hostLoaded = page.waitForResponse(
      (response) => response.url().endsWith("/wallet-host.js") && response.ok(),
    );
    await startSession(page, { scenario: "cards", express: true });
    await hostLoaded;

    await expect(page.locator("#express-events")).toContainText('"wallets": []');
    // A child of the merchant's mount element, not an iframe; its shadow root is closed.
    await expect(page.locator("#express > div")).toHaveCount(1);
    await expect(page.locator("#express iframe")).toHaveCount(0);
    // It combines with the card element.
    await expect(cardFrame(page).locator('input[name="cardnumber"]')).toBeVisible();
  });
});

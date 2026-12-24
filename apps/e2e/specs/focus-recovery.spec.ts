// `focus()` is kept when Chromium drops it while a cross-site frame loads (the loader's `withFocusDropRecovery`). The drop
// needs a frame to move to a new renderer process a few milliseconds after the focus, so each attempt loads a frame of a
// new site at a random moment around the call, until the drop has happened several times.
import type { Locator } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";
import { paymentFrame } from "../support/playground.js";
import { startStrip, walletEvents } from "../support/payment-strip.js";

const DROPS_WANTED = 3;
// Far past what is needed: about one attempt in ten drops.
const MAX_ATTEMPTS = 200;

// Playwright's headless Chromium keeps most sites in one process; the drop needs them apart, as in a real Chrome.
test.use({ launchOptions: { args: ["--site-per-process"] } });

/** Adds a frame of a new site, calls `focus()` `delayMs` later and waits for the load; returns how long the load took. */
async function focusWhileLoading({
  attempt,
  delayMs,
}: {
  attempt: number;
  delayMs: number;
}): Promise<number> {
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => {
    frame.onload = resolve;
  });
  const start = performance.now();
  frame.src = `http://load-${attempt}.test/`;
  document.body.append(frame);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  document.querySelector<HTMLElement>("#element-focus")?.click();
  await loaded;
  frame.remove();
  return performance.now() - start;
}

const blurCount = (input: Locator): Promise<number> =>
  input.evaluate((element) => Number(element.dataset["blurs"] ?? 0));

test("focus() keeps every typed digit while cross-site frames load", async ({ page }) => {
  await page.route(/^http:\/\/load-\d+\.test\//, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await startStrip(page);
  const number = paymentFrame(page).getByRole("textbox", { name: "Card number" });
  await expect(walletEvents(page)).toContainText("walletsready");
  await page.locator("#element-target").selectOption("payment");
  await number.evaluate((input) => {
    input.addEventListener("blur", () => {
      input.dataset["blurs"] = String(Number(input.dataset["blurs"] ?? 0) + 1);
    });
  });

  let drops = 0;
  let loadMs = 20;
  for (let attempt = 0; attempt < MAX_ATTEMPTS && drops < DROPS_WANTED; attempt += 1) {
    const before = await blurCount(number);
    loadMs = await page.evaluate(focusWhileLoading, { attempt, delayMs: Math.random() * loadMs });
    await expect(number).toBeFocused();
    await page.keyboard.type("4242");
    await expect(number).toHaveValue("4242");
    if ((await blurCount(number)) > before) drops += 1;
    // A click on the merchant page: the next attempt starts with the focus there again.
    await page.locator("#element-clear").click();
    await expect(number).toHaveValue("");
  }
  // Without one the run proved nothing; if Chromium no longer drops the focus, the workaround can go.
  expect(drops).toBeGreaterThan(0);
});

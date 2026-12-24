// Manual hunt (not in CI: it chases a browser race), for a new Chromium: does it still drop the focus of a frame while a
// cross-site frame loads, and does `withFocusDropRecovery` still take it back? Run it with `pnpm dev` running.
// Each attempt loads a frame of a new site at a random moment around `focus()`, until the drop has happened several times.
// Usage: pnpm --filter @repo/e2e hunt:focus-drop. Exit 1 when typed digits are lost, or when no drop is seen: then the
// workaround may have nothing left to do.
import { chromium, expect } from "@playwright/test";

const DROPS_WANTED = 3;
// Far past what is needed: about one attempt in ten drops.
const MAX_ATTEMPTS = 200;

/** Adds a frame of a new site, calls `focus()` `delayMs` later and waits for the load; returns how long the load took. */
async function focusWhileLoading({ attempt, delayMs }) {
  const frame = globalThis.document.createElement("iframe");
  const loaded = new Promise((resolve) => {
    frame.onload = resolve;
  });
  const start = performance.now();
  frame.src = `http://load-${attempt}.test/`;
  globalThis.document.body.append(frame);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  globalThis.document.querySelector("#element-focus")?.click();
  await loaded;
  frame.remove();
  return performance.now() - start;
}

// Headless Chromium keeps most sites in one process; the drop needs them apart, as in a real Chrome.
const browser = await chromium.launch({ args: ["--site-per-process"] });
try {
  const page = await browser.newPage();
  await page.route(/^http:\/\/load-\d+\.test\//, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost:5252");
  await expect(page.locator("#session-form [name=publishableKey]")).not.toHaveValue("");
  // The `cards` scenario offers no wallet, so no third-party script is loaded.
  await page.locator("#create-form [name=scenario]").selectOption("cards");
  await page.locator("#create").click();
  await expect(page.locator("#session-form [name=clientSecret]")).not.toHaveValue("");
  await page.locator("#mode").selectOption("payment");
  await page.getByRole("button", { name: "initPaymentSession()" }).click();

  const number = page
    .frameLocator('#payment iframe[src*="/payment.html"]')
    .getByRole("textbox", { name: "Card number" });
  await expect(number).toBeVisible();
  await page.locator("#element-target").selectOption("payment");
  await number.evaluate((input) => {
    input.addEventListener("blur", () => {
      input.dataset.blurs = String(Number(input.dataset.blurs ?? 0) + 1);
    });
  });
  const blurCount = () => number.evaluate((input) => Number(input.dataset.blurs ?? 0));

  let drops = 0;
  let attempt = 0;
  let loadMs = 20;
  for (; attempt < MAX_ATTEMPTS && drops < DROPS_WANTED; attempt += 1) {
    const before = await blurCount();
    loadMs = await page.evaluate(focusWhileLoading, { attempt, delayMs: Math.random() * loadMs });
    await expect.poll(() => number.evaluate((input) => input.ownerDocument.hasFocus())).toBe(true);
    await page.keyboard.type("4242");
    await expect(number).toHaveValue("4242");
    if ((await blurCount()) > before) drops += 1;
    // A click on the merchant page: the next attempt starts with the focus there again.
    await page.locator("#element-clear").click();
    await expect(number).toHaveValue("");
  }
  console.log(
    `Chromium ${browser.version()}: ${drops} drops in ${attempt} attempts, no digit lost.`,
  );
  if (drops === 0) {
    console.log("No drop seen: check whether the focus workaround (ADR-077) can be removed.");
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}

// `focus()` is kept when Chromium drops it (the loader's `withFocusDropRecovery`). The real drop is a browser race, so it is
// hunted by hand (`scripts/focus-drop-hunt.js`). Here the real payment frame gives the focus to the page, which leaves the
// same state and signal as a drop: the frame is blurred, and the page's window gets `focus` while its iframe is still active.
import { expect, test } from "../support/csp-guard.js";
import { paymentFrame } from "../support/playground.js";
import { startStrip, walletEvents } from "../support/payment-strip.js";

test("focus() takes the focus back when the page is told the payment frame lost it", async ({
  page,
}) => {
  await startStrip(page);
  const number = paymentFrame(page).getByRole("textbox", { name: "Card number" });
  // No wallet page is left to load, so nothing else moves the focus.
  await expect(walletEvents(page)).toContainText("walletsready");
  await page.locator("#element-target").selectOption("payment");
  await page.locator("#element-focus").click();
  await expect(number).toBeFocused();
  await number.evaluate((input) => {
    input.addEventListener("blur", () => {
      input.dataset["blurred"] = "true";
    });
    // The frame takes back only a focus it lost a moment ago (its unit test covers that window). Its clock is stopped, so a
    // loaded machine cannot turn this into a failure.
    const stoppedAt = performance.now();
    performance.now = () => stoppedAt;
  });

  await number.evaluate(() => {
    window.parent.focus();
  });

  await expect(number).toHaveAttribute("data-blurred", "true");
  // The focused element of a frame stays its own when the frame loses the focus, so ask the document.
  await expect.poll(() => number.evaluate((input) => input.ownerDocument.hasFocus())).toBe(true);
  await page.keyboard.type("4242");
  await expect(number).toHaveValue("4242");
});

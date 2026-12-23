// Element methods against the mock backend: update() without a remount, disabled, showBrandIcon,
// clear(), focus(), blur(), and the invalid_option errors.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard, typeInto } from "../support/card.js";
import { cardFrame, startSession } from "../support/playground.js";

const numberFrame = (page: Page) => page.frameLocator("#split-number iframe");
const numberInput = (page: Page) => numberFrame(page).locator('input[name="cardnumber"]');

/** Picks the target element and runs `update()` with a JSON patch (null stands for undefined). */
const update = async (page: Page, target: string, patch: string): Promise<void> => {
  await page.locator("#element-target").selectOption(target);
  await page.locator("#element-patch").fill(patch);
  await page.locator("#element-update").click();
};

const method = async (page: Page, target: string, button: string): Promise<void> => {
  await page.locator("#element-target").selectOption(target);
  await page.locator(button).click();
};

const status = (page: Page) => page.locator("#element-status");

test.describe("element methods", () => {
  test("update({ placeholder }) keeps the frame and what was typed", async ({ page }) => {
    await startSession(page, { scenario: "cards", mode: "split" });
    await typeInto(numberFrame(page), "cardnumber", "4242");
    // A marker on the iframe element survives only if the element is not replaced.
    await page.locator("#split-number iframe").evaluate((element) => {
      element.setAttribute("data-kept", "1");
    });
    const frameCount = page.frames().length;

    await update(page, "cardNumber", '{"placeholder":"X"}');
    await expect(numberInput(page)).toHaveAttribute("placeholder", "X");
    await expect(numberInput(page)).toHaveValue("4242");
    await expect(page.locator("#split-number iframe")).toHaveAttribute("data-kept", "1");
    expect(page.frames().length).toBe(frameCount);

    // null stands for undefined: the placeholder goes back to its default.
    await update(page, "cardNumber", '{"placeholder":null}');
    await expect(numberInput(page)).not.toHaveAttribute("placeholder", "X");
  });

  test("disabled disables the input and keeps the value; undefined enables it again", async ({
    page,
  }) => {
    await startSession(page, { scenario: "cards", mode: "split" });
    await typeInto(numberFrame(page), "cardnumber", "4242");
    await update(page, "cardNumber", '{"disabled":true}');
    await expect(numberInput(page)).toBeDisabled();
    await expect(numberInput(page)).toHaveValue("4242");
    await update(page, "cardNumber", '{"disabled":null}');
    await expect(numberInput(page)).toBeEnabled();
    await expect(numberInput(page)).toHaveValue("4242");
  });

  test("showBrandIcon false hides the brand badge; the typed brand stays", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    await typeInto(cardFrame(page), "cardnumber", "4242424242424242");
    await expect(page.locator("#card-events")).toContainText('"brand": "visa"');
    const badge = cardFrame(page).locator('[data-part="brand"]');
    await expect(badge).toBeVisible();
    await update(page, "card", '{"showBrandIcon":false}');
    await expect(status(page)).toContainText('"ok": "update"');
    await expect(badge).toHaveCount(0);
    await expect(page.locator("#card-events")).toContainText('"brand": "visa"');
  });

  test("clear() empties every input and reports an empty change", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    await fillCombinedCard(cardFrame(page));
    await expect(cardFrame(page).locator('input[name="cardnumber"]')).not.toHaveValue("");
    await method(page, "card", "#element-clear");
    for (const name of ["cardnumber", "exp-date", "cvc"]) {
      await expect(cardFrame(page).locator(`input[name="${name}"]`)).toHaveValue("");
    }
    await expect(page.locator("#card-events")).toContainText('"empty": true');
  });

  test("focus() focuses the first input and blur() removes the focus", async ({ page }) => {
    await startSession(page, { scenario: "cards" });
    const number = cardFrame(page).locator('input[name="cardnumber"]');
    await method(page, "card", "#element-focus");
    await expect(number).toBeFocused();
    await method(page, "card", "#element-blur");
    await expect(number).not.toBeFocused();
  });

  test("update() rejects brand, unknown keys and wrong types with invalid_option", async ({
    page,
  }) => {
    await startSession(page, { scenario: "cards", mode: "split" });
    for (const patch of ['{"brand":"visa"}', '{"bogus":1}', '{"placeholder":5}']) {
      await update(page, "cardNumber", patch);
      await expect(status(page)).toContainText('"code": "invalid_option"');
    }
    // showBrandIcon exists on cardNumber and card only.
    await update(page, "cardCvc", '{"showBrandIcon":false}');
    await expect(status(page)).toContainText('"code": "invalid_option"');
  });
});

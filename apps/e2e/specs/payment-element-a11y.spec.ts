// Accessibility basics of the payment element: the tree each layout exposes, names of the controls, the keyboard, the
// error announcement and the right-to-left language. There is no axe runner (a new library); the tree is the contract.
import { expect, test } from "../support/csp-guard.js";

import { typeInto } from "../support/card.js";
import { paymentFrame } from "../support/playground.js";
import { startPayment } from "../support/payment-element.js";
import { walletEvents } from "../support/payment-strip.js";

const TWO = { include: ["ideal", "paypal"], order: ["ideal"] };

test.describe("the tree of each layout", () => {
  test("tabs", async ({ page }) => {
    await startPayment(page, "tabs", { paymentOptions: TWO });
    await expect(paymentFrame(page).locator("fieldset")).toMatchAriaSnapshot(`
      - group "Payment method":
        - text: Payment method
        - tablist "Payment method":
          - tab "iDEAL" [selected]
          - tab "PayPal"
        - tabpanel "iDEAL":
          - paragraph: You will be redirected to iDEAL to complete your payment.
    `);
  });

  test("accordion", async ({ page }) => {
    await startPayment(page, "accordion", { paymentOptions: TWO });
    await expect(paymentFrame(page).locator("fieldset")).toMatchAriaSnapshot(`
      - group "Payment method":
        - text: Payment method
        - heading "iDEAL" [level=3]:
          - button "iDEAL" [expanded]
        - group "iDEAL":
          - paragraph: You will be redirected to iDEAL to complete your payment.
        - heading "PayPal" [level=3]:
          - button "PayPal"
    `);
  });

  test("list", async ({ page }) => {
    await startPayment(page, "list", { paymentOptions: TWO });
    await expect(paymentFrame(page).locator("fieldset")).toMatchAriaSnapshot(`
      - group "Payment method":
        - text: Payment method
        - radiogroup "Payment method":
          - radio "iDEAL" [checked]
          - text: iDEAL
          - group "iDEAL":
            - paragraph: You will be redirected to iDEAL to complete your payment.
          - radio "PayPal"
          - text: PayPal
    `);
  });

  test("saved cards have names with the brand, the last four and the expiry", async ({ page }) => {
    await startPayment(page, "tabs", { scenario: "payment-element-saved" });
    const frame = paymentFrame(page);
    await expect(frame.getByRole("radiogroup", { name: "Saved payment methods" })).toBeVisible();
    await expect(frame.getByRole("radiogroup", { name: "Saved payment methods" }))
      .toMatchAriaSnapshot(`
      - radiogroup "Saved payment methods":
        - radio "Visa ending 4242, expires 12/2030 Default" [checked]
        - text: Visa ending 4242, expires 12/2030 Default
        - group "Security code for Visa ending 4242"
        - radio "Amex ending 0005, expires 11/2031"
        - text: Amex ending 0005, expires 11/2031
        - radio "Visa ending 1881, expires 01/2020 Expired" [disabled]
        - text: Visa ending 1881, expires 01/2020 Expired
        - radio "Mastercard ending 4444, expires 06/2032"
        - text: Mastercard ending 4444, expires 06/2032
    `);
  });
});

test.describe("the keyboard", () => {
  test("tabs: arrows move the focus, Enter chooses", async ({ page }) => {
    await startPayment(page, "tabs", { paymentOptions: TWO });
    const frame = paymentFrame(page);
    const ideal = frame.getByRole("tab", { name: "iDEAL" });
    const paypal = frame.getByRole("tab", { name: "PayPal" });
    await ideal.focus();
    await page.keyboard.press("ArrowRight");
    await expect(paypal).toBeFocused();
    // Manual activation: moving over a tab asks for no form.
    await expect(ideal).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(paypal).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#payment-events")).toContainText('"type": "paypal"');
  });

  test("list: arrows choose", async ({ page }) => {
    await startPayment(page, "list", { paymentOptions: TWO });
    const frame = paymentFrame(page);
    await frame.getByRole("radio", { name: "iDEAL" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(frame.getByRole("radio", { name: "PayPal" })).toBeChecked();
    await expect(page.locator("#payment-events")).toContainText('"type": "paypal"');
  });

  test("accordion: Enter opens a method and closes the open one", async ({ page }) => {
    await startPayment(page, "accordion", { paymentOptions: TWO });
    const frame = paymentFrame(page);
    const paypal = frame.getByRole("button", { name: "PayPal" });
    await paypal.focus();
    await page.keyboard.press("Enter");
    await expect(paypal).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Enter");
    await expect(paypal).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#payment-events")).toContainText('"selected": null');
  });

  test("Tab goes from the saved card to its code, then to the other methods", async ({ page }) => {
    await startPayment(page, "tabs", { scenario: "payment-element-saved" });
    const frame = paymentFrame(page);
    // The saved-card list is rendered when the selected card shows its code field; focusing before that can hit a
    // radio that is then re-rendered, and the focus is lost.
    const code = frame.getByRole("textbox", { name: "Security code" });
    await expect(code).toBeVisible();
    await expect(frame.locator('[aria-busy="true"]')).toHaveCount(0);
    // Chromium can give the focus back to the page while the wallet strip's cross-site pages load.
    await expect(walletEvents(page)).toContainText("walletsready");
    const saved = frame.getByRole("radio", { name: /Visa ending 4242/ });
    await saved.focus();
    await expect(saved).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(code).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      frame.getByRole("button", { name: "Use a different payment method" }),
    ).toBeFocused();
  });
});

test("a refused confirm is announced and marks the field", async ({ page }) => {
  await startPayment(page, "tabs", { scenario: "payment-element-saved" });
  const frame = paymentFrame(page);
  await expect(frame.getByRole("textbox", { name: "Security code" })).toBeVisible();
  await page.locator("#pay-payment").click();
  await expect(frame.getByRole("status").filter({ hasText: /\S/ })).toBeVisible();
  await expect(frame.getByRole("textbox", { name: "Security code" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test.describe("Arabic", () => {
  test("the frame is right to left, with left-to-right inputs for codes and emails", async ({
    page,
  }) => {
    await startPayment(page, "tabs", { locale: "ar", paymentOptions: { include: ["paypal"] } });
    const frame = paymentFrame(page);
    await expect(frame.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(frame.locator("html")).toHaveAttribute("lang", "ar");
    await expect(frame.getByRole("heading", { name: /PayPal/ })).toBeVisible();
    await expect(frame.locator('[name="email"]')).toHaveAttribute("dir", "ltr");
  });

  test("the arrows are mirrored in the tab list", async ({ page }) => {
    await startPayment(page, "tabs", { locale: "ar", paymentOptions: TWO });
    const frame = paymentFrame(page);
    const [first, second] = [frame.getByRole("tab").nth(0), frame.getByRole("tab").nth(1)];
    await first.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(second).toBeFocused();
  });

  test("a card input stays left to right", async ({ page }) => {
    await startPayment(page, "tabs", { locale: "ar" });
    const frame = paymentFrame(page);
    await typeInto(frame, "cardnumber", "4242");
    await expect(frame.locator('input[name="cardnumber"]')).toHaveAttribute("dir", "ltr");
  });
});

// Fills the headless billing inputs of the examples and the playground, found by their `data-field` id.
import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";

/** The two names the recorded card config requires for every connector. */
const DEFAULT_BILLING: Readonly<Record<string, string>> = {
  "billing.address.first_name": "Ada",
  "billing.address.last_name": "Lovelace",
};

/**
 * Waits for each input to render (the schema arrives after the session), then types its value.
 * `scope` narrows the search when a page renders more than one billing form.
 */
export async function fillBilling(
  scope: Page | Locator,
  values: Readonly<Record<string, string>> = DEFAULT_BILLING,
): Promise<void> {
  for (const [id, text] of Object.entries(values)) {
    const field = scope.locator(`[data-field="${id}"]`);
    await expect(field).toBeVisible();
    const tag = await field.evaluate((element) => element.tagName);
    if (tag === "SELECT") await field.selectOption(text);
    else await field.fill(text);
  }
}

/**
 * Types the values into the address element's frame, by field id (`name` attribute). A select takes its option;
 * a text input gets a click and keystrokes, as a customer would.
 */
export async function fillAddress(
  frame: FrameLocator,
  values: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [id, text] of Object.entries(values)) {
    const field = frame.locator(`[name="${id}"]`);
    await expect(field).toBeVisible();
    // The billing state is a text input until the frame has loaded the list of the country, and keys typed across the swap are
    // lost. Only billing: with an address element, the payment element's shipping state stays a text input.
    if (id === "billing.address.state") await expect(field).toHaveJSProperty("tagName", "SELECT");
    const tag = await field.evaluate((element) => element.tagName);
    if (tag === "SELECT") {
      await field.selectOption(text);
    } else {
      await field.click();
      await field.pressSequentially(text);
    }
  }
}

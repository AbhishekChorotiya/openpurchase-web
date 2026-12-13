// Fills the headless billing inputs of the examples and the playground, found by their `data-field` id.
import { expect, type Locator, type Page } from "@playwright/test";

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
    const tag = await field.evaluate((el) => el.tagName);
    if (tag === "SELECT") await field.selectOption(text);
    else await field.fill(text);
  }
}

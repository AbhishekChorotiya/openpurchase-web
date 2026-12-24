// The address element as the billing UI of the playground: the SDK shows the billing fields in its own frame,
// collects them and sends them at confirm; the merchant page sees only completeness and an error code.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { fillCombinedCard } from "../support/card.js";
import {
  addressFrame,
  cardFrame,
  confirmResult,
  startSession,
  type StartOptions,
} from "../support/playground.js";
import {
  confirmBodies,
  countListRequests,
  countSdkConfigRequests,
  watchHostSight,
  watchProblems,
} from "../support/watch.js";

const STATE = "billing.address.state";
const COUNTRY = "billing.address.country";
const NAMES = { "billing.address.first_name": "Ada", "billing.address.last_name": "Lovelace" };
const DE_ADDRESS = {
  ...NAMES,
  "billing.address.line1": "1 Main St",
  "billing.address.city": "Berlin",
  "billing.address.zip": "10115",
};
const EMAIL = "ada@example.com";

const start = (page: Page, options: StartOptions) =>
  startSession(page, { billingUi: "address", ...options });

const field = (page: Page, id: string, title?: string) =>
  addressFrame(page, title).locator(`[name="${id}"]`);

/** The state is a text input until the frame has loaded the list of the country, then a select. */
const stateSelect = async (page: Page) => {
  await expect(field(page, STATE)).toHaveJSProperty("tagName", "SELECT");
  return field(page, STATE);
};

/** The card and the address element are both mounted and the address fields are rendered. */
async function ready(page: Page): Promise<void> {
  await expect(field(page, "billing.address.first_name")).toBeVisible();
}

/** Holds the US state list back until the returned function is called, so the state stays a text input. */
async function holdUsStates(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/us-*.js", async (route) => {
    await gate;
    await route.continue();
  });
  return () => {
    release();
  };
}

/** Reads a nested key of an unknown JSON body. */
function at(body: unknown, path: string): unknown {
  let node: unknown = body;
  for (const key of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = Object.entries(node).find(([name]) => name === key)?.[1];
  }
  return node;
}

const pay = async (page: Page): Promise<void> => {
  await fillCombinedCard(cardFrame(page));
  await page.locator("#pay").click();
};

test.describe("pay with the card and the address element", () => {
  test("billing-required in DE succeeds and sends no state", async ({ page }) => {
    const problems = await watchProblems(page);
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), {
      ...DE_ADDRESS,
      [COUNTRY]: "DE",
      email: EMAIL,
    });
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    expect(confirms.count()).toBe(1);
    const [body] = confirms.bodies();
    expect(at(body, "payment_method_data.billing.address.city")).toBe("Berlin");
    expect(at(body, "payment_method_data.billing.address.country")).toBe("DE");
    expect(at(body, `payment_method_data.${STATE}`)).toBeUndefined();
    expect(problems.pageErrors).toEqual([]);
    expect(problems.consoleErrors).toEqual([]);
    expect(await problems.cspViolations()).toEqual([]);
  });

  test("the playground shows change events without values", async ({ page }) => {
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), { "billing.address.first_name": "Zqevent" });
    await expect(page.locator("#address-events")).toContainText('"complete": false');
    expect(await page.locator("#address-events").textContent()).not.toContain("Zqevent");
  });

  test("billing-required-customer hides the prefilled email and still pays", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required-customer" });
    await ready(page);
    await expect(field(page, "email")).toHaveCount(0);
    await expect(field(page, "billing.email")).toHaveCount(0);
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "DE" });
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    // The engine fills the email the intent already has.
    const [body] = confirms.bodies();
    expect(String(at(body, "payment_method_data.billing.email"))).toContain("@");
  });

  test("billing-required-root-email writes the email at the root", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required-root-email" });
    await ready(page);
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "DE", email: EMAIL });
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    const [body] = confirms.bodies();
    expect(at(body, "email")).toBe(EMAIL);
  });
});

test.describe("country and state", () => {
  test("the US shows the state, Germany hides it, and the typed state comes back", async ({
    page,
  }) => {
    const lists = countListRequests(page);
    const configs = countSdkConfigRequests(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), { [COUNTRY]: "US" });
    await (await stateSelect(page)).selectOption("CA");
    await field(page, COUNTRY).selectOption("DE");
    await expect(field(page, STATE)).toHaveCount(0);
    await field(page, COUNTRY).selectOption("US");
    await expect(field(page, STATE)).toHaveValue("CA");
    // Rapid changes settle on the last choice.
    await field(page, COUNTRY).selectOption("DE");
    await field(page, COUNTRY).selectOption("US");
    await field(page, COUNTRY).selectOption("DE");
    await expect(field(page, STATE)).toHaveCount(0);
    await expect(field(page, COUNTRY)).toHaveValue("DE");
    expect(lists()).toBe(1);
    expect(configs()).toBe(1);
  });

  test("the frame is as tall as its content right after ready, even below the fold", async ({
    page,
  }) => {
    await start(page, { scenario: "billing-required" });
    await ready(page);
    const frame = page.locator('iframe[title="Billing address"]');
    // The iframe starts below the fold: the browser gives such a frame no rendering updates, and no interaction happens.
    const viewport = page.viewportSize()?.height ?? 0;
    expect((await frame.boundingBox())?.y ?? 0).toBeGreaterThan(viewport);
    const content = await addressFrame(page)
      .locator("#root")
      .evaluate((root) => root.getBoundingClientRect().height);
    expect(content).toBeGreaterThan(100);
    await expect
      .poll(async () => (await frame.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(content - 2);
  });

  test("the frame height follows its content", async ({ page }) => {
    await start(page, { scenario: "billing-required" });
    await ready(page);
    const frame = page.locator('iframe[title="Billing address"]');
    const first = field(page, "billing.address.first_name");
    const before = (await frame.boundingBox())?.height ?? 0;
    // An error line under a field makes the content taller.
    await first.click();
    await first.blur();
    await expect(first).toHaveAttribute("aria-invalid", "true");
    await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(before);
  });

  test("a blank state is refused before any request, shown in the frame, then fixed", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "US", email: EMAIL });
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    await expect(confirmResult(page)).toContainText(STATE);
    expect(confirms.count()).toBe(0);
    const state = await stateSelect(page);
    await expect(state).toHaveAttribute("aria-invalid", "true");
    await expect(state).toBeFocused();
    const describedBy = (await state.getAttribute("aria-describedby")) ?? "";
    await expect(addressFrame(page).locator(`[id="${describedBy}"]`)).not.toBeEmpty();
    await state.selectOption("CA");
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    expect(confirms.count()).toBe(1);
  });

  test("a state typed before its list stays as typed, then pays as the code of the list", async ({
    page,
  }) => {
    const release = await holdUsStates(page);
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillCombinedCard(cardFrame(page));
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "US", email: EMAIL });
    const state = field(page, STATE);
    const events = page.locator("#address-events");
    await state.click();
    await state.pressSequentially("Calif");
    await expect(events).toContainText('"complete": true');
    release();
    // The list has arrived: the same text is no longer enough, and the input stays as the customer left it.
    await expect(events).toContainText('"complete": false');
    await expect(state).toHaveJSProperty("tagName", "INPUT");
    await expect(state).toHaveValue("Calif");
    await expect(state).toBeFocused();
    await state.pressSequentially("ornia");
    await expect(events).toContainText('"complete": true');
    // Enter submits nothing and changes nothing.
    await state.press("Enter");
    await expect(state).toHaveJSProperty("tagName", "INPUT");
    expect(confirms.count()).toBe(0);
    // The click on the merchant's page leaves the field: it becomes the list (emptied again by the successful payment).
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    expect(at(confirms.bodies()[0], `payment_method_data.${STATE}`)).toBe("CA");
    await expect(state).toHaveJSProperty("tagName", "SELECT");
  });

  test("Tab turns a typed state into the list without moving the focus or the label", async ({
    page,
  }) => {
    const release = await holdUsStates(page);
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillCombinedCard(cardFrame(page));
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "US", email: EMAIL });
    const state = field(page, STATE);
    const events = page.locator("#address-events");
    await state.click();
    await state.pressSequentially("Zqland");
    await expect(events).toContainText('"complete": true');
    release();
    await expect(events).toContainText('"complete": false');
    await page.keyboard.press("Tab");
    // A name the list lacks: no choice is guessed, and the field asks for one.
    await expect(state).toHaveJSProperty("tagName", "SELECT");
    await expect(field(page, COUNTRY)).toBeFocused();
    await expect(state).toHaveValue("");
    await expect(state).toHaveAttribute("aria-invalid", "true");
    await expect(state).toHaveAccessibleName("State or region");
    await expect(state).toHaveAccessibleDescription(/\S/);
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    await expect(confirmResult(page)).toContainText(STATE);
    expect(confirms.count()).toBe(0);
  });

  test("paying right after a country change does not skip the state", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "DE", email: EMAIL });
    await fillCombinedCard(cardFrame(page));
    await field(page, COUNTRY).selectOption("US");
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    expect(confirms.count()).toBe(0);
  });
});

test.describe("saved card", () => {
  const paySaved = async (page: Page): Promise<void> => {
    await expect(page.locator("#saved-list input[type=radio]").first()).toBeChecked();
    const cvc = page.frameLocator("#saved-cvc-field iframe").locator('input[name="cvc"]');
    await cvc.click();
    await cvc.pressSequentially("123");
    await page.locator("#pay-saved").click();
  };

  test("a blank element does not make the SDK refuse and shows no error", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required-saved", mode: "saved" });
    await ready(page);
    await paySaved(page);
    // The backend, not the SDK, answers: the saved card is never refused for missing billing (ADR-041).
    await expect(confirmResult(page)).toContainText("IR_04");
    expect(confirms.count()).toBe(1);
    await expect(addressFrame(page).locator('[aria-invalid="true"]')).toHaveCount(0);
    await expect(addressFrame(page).locator("p[tabindex='-1']")).toHaveCount(0);
  });

  test("a filled element sends its billing fields in the confirm request", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required-saved", mode: "saved" });
    await ready(page);
    // The customer fixture prefills the email, so the element hides it and only the address is typed.
    await fillAddress(addressFrame(page), { ...DE_ADDRESS, [COUNTRY]: "DE" });
    await paySaved(page);
    await expect.poll(() => confirms.count()).toBe(1);
    const [body] = confirms.bodies();
    expect(at(body, "payment_method_data.billing.address.city")).toBe("Berlin");
    expect(at(body, "payment_method_data.billing.address.country")).toBe("DE");
    expect(at(body, "payment_method_data.billing.address.zip")).toBe("10115");
  });

  test("an invalid entry is sent as it is and is not refused or shown", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, { scenario: "billing-required-saved", mode: "saved" });
    await ready(page);
    // A digits-only name fails the `name` rule; for a saved card it is sent as typed and never shown as an error.
    await fillAddress(addressFrame(page), { "billing.address.first_name": "12345" });
    await paySaved(page);
    await expect.poll(() => confirms.count()).toBe(1);
    const [body] = confirms.bodies();
    expect(at(body, "payment_method_data.billing.address.first_name")).toBe("12345");
    // Leaving the field still shows its inline error (validation on touch); confirm adds no error summary.
    await expect(addressFrame(page).locator("p[tabindex='-1']")).toHaveCount(0);
  });
});

test.describe("accessibility", () => {
  test("every control has a name, a group names the form and Tab follows the visual order", async ({
    page,
  }) => {
    // The US state list is held until Tab has reached the state field, so the field changes its kind under the focus.
    const release = await holdUsStates(page);
    await start(page, { scenario: "billing-required" });
    await ready(page);
    await fillAddress(addressFrame(page), { [COUNTRY]: "US" });
    const frame = addressFrame(page);
    await expect(frame.getByRole("group", { name: "Address" })).toBeVisible();
    const controls = frame.locator("input, select");
    const count = await controls.count();
    expect(count).toBeGreaterThan(5);
    const names = await controls.evaluateAll((all) =>
      all.map((element) =>
        element instanceof HTMLInputElement || element instanceof HTMLSelectElement
          ? (element.labels?.[0]?.textContent ?? "")
          : "",
      ),
    );
    expect(names.filter((name) => name.trim() === "")).toEqual([]);
    for (const name of names) await expect(frame.getByLabel(name, { exact: true })).toHaveCount(1);
    // Tab goes through the controls in document order, then leaves the frame.
    const order = await controls.evaluateAll((all) =>
      all.map((element) => element.getAttribute("name") ?? ""),
    );
    await controls.first().focus();
    for (const name of order.slice(1)) {
      await page.keyboard.press("Tab");
      await expect(field(page, name)).toBeFocused();
      if (name !== STATE) continue;
      await expect(field(page, STATE)).toHaveJSProperty("tagName", "INPUT");
      release();
      const select = await stateSelect(page);
      await expect(select).toBeFocused();
      // The swap is not the customer leaving the field, so nothing is said to be wrong with it.
      await expect(select).toHaveAttribute("aria-invalid", "false");
      await expect(select).toHaveAccessibleName(/\S/);
    }
    await page.keyboard.press("Tab");
    await expect(frame.locator("input:focus, select:focus")).toHaveCount(0);
  });

  test("an error names its control and the first invalid control gets the focus", async ({
    page,
  }) => {
    await start(page, { scenario: "billing-required" });
    await ready(page);
    const first = field(page, "billing.address.first_name");
    await first.click();
    await first.blur();
    await expect(first).toHaveAttribute("aria-invalid", "true");
    const describedBy = (await first.getAttribute("aria-describedby")) ?? "";
    await expect(addressFrame(page).locator(`[id="${describedBy}"]`)).not.toBeEmpty();
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect(first).toBeFocused();
  });

  test("ar: right to left, Arabic labels, the email stays left to right", async ({ page }) => {
    await start(page, { scenario: "billing-required", locale: "ar" });
    const title = "عنوان الفوترة";
    await expect(field(page, "billing.address.first_name", title)).toBeVisible();
    const frame = addressFrame(page, title);
    const html = frame.locator("html");
    await expect(html).toHaveAttribute("dir", "rtl");
    await expect(html).toHaveAttribute("lang", "ar");
    await expect(frame.getByRole("group", { name: "العنوان" })).toBeVisible();
    await expect(field(page, "email", title)).toHaveAttribute("dir", "ltr");
    const label = await field(page, "billing.address.first_name", title).evaluate((element) =>
      element instanceof HTMLInputElement || element instanceof HTMLSelectElement
        ? (element.labels?.[0]?.textContent ?? "")
        : "",
    );
    expect(label).not.toBe("First name");
    expect(label).toMatch(/\p{Script=Arabic}/u);
  });
});

test.describe("what the merchant page never sees", () => {
  test("typed values, shown defaults and the prefilled email reach only the confirm request", async ({
    page,
  }) => {
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    const typed = {
      "billing.address.first_name": "Zqfirst7421",
      "billing.address.line1": "Zqline1 7421",
      "billing.address.city": "Zqcity7421",
      "billing.address.zip": "Zq7421",
    };
    // The merchant's own `defaultValues`: the page sends them to the frame, so only what comes back to it is checked.
    const defaults = { "billing.address.last_name": "Zqdefaultlast7421" };
    // The customer fixture carries this email on the payment, so the frame never shows it.
    const prefilled = "customer@example.com";
    await start(page, { scenario: "billing-required-customer", addressDefaults: defaults });
    await ready(page);
    // The shown default is in the field, so the customer only types the rest.
    await expect(field(page, "billing.address.last_name")).toHaveValue("Zqdefaultlast7421");
    await fillAddress(addressFrame(page), { ...typed, [COUNTRY]: "US" });

    const expectNoLeak = async (): Promise<void> => {
      const seen = await sight();
      // The test is vacuous if the page saw no change event come back from the frame.
      expect(
        seen.received.filter((text) => text.includes("address.changed")).length,
      ).toBeGreaterThan(0);
      const fromFrame = [...seen.received, ...seen.urlTexts, ...seen.logs, ...seen.otherRequests];
      const everywhere = [...seen.sent, ...fromFrame, seen.pageText];
      for (const secret of [...Object.values(typed), prefilled]) {
        expect(
          everywhere.filter((text) => text.includes(secret)),
          secret,
        ).toEqual([]);
      }
      // The page's own input holds the defaults and it posted them, so those two places are left out.
      for (const secret of Object.values(defaults)) {
        expect(
          fromFrame.filter((text) => text.includes(secret)),
          secret,
        ).toEqual([]);
      }
    };

    // Refused: the state is blank.
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    expect(confirms.count()).toBe(0);
    await expectNoLeak();

    await field(page, STATE).selectOption("CA");
    await page.locator("#pay").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    // The request body is where the values go: the test is vacuous if they are not there.
    const body = JSON.stringify(confirms.bodies());
    for (const secret of [...Object.values(typed), ...Object.values(defaults), prefilled]) {
      expect(body).toContain(secret);
    }
    await expectNoLeak();
  });
});

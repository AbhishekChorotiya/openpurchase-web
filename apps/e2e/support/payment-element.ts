// Driving the payment element's frame in the playground's "payment" mode: choose a method in any layout, fill what its
// form asks for, pay, and follow the mock's redirect page back. Every wait is on an element state or an event.
import { expect, type FrameLocator, type Page } from "@playwright/test";

import { paymentFrame, startSession, type StartOptions } from "./playground.js";

export type Layout = "tabs" | "accordion" | "list";
export const LAYOUTS: readonly Layout[] = ["tabs", "accordion", "list"];

/** The nine non-card methods the mock lists, with the label the frame shows. */
export const METHODS = {
  ideal: "iDEAL",
  eps: "EPS",
  przelewy24: "Przelewy24",
  klarna: "Klarna",
  afterpay_clearpay: "Afterpay / Clearpay",
  paypal: "PayPal",
  ali_pay: "Alipay",
  knet: "KNET",
  benefit: "Benefit",
} as const;
export type MethodType = keyof typeof METHODS;

/** Values by field id for whatever a method's form asks for; a field with no entry here stays empty. */
const VALUES: Readonly<Record<string, string>> = {
  "billing.address.first_name": "Ada",
  "billing.address.last_name": "Lovelace",
  email: "ada@example.com",
  "billing.address.line1": "1 Main St",
  "billing.address.line2": "Apt 1",
  "billing.address.city": "San Francisco",
  "billing.address.zip": "94105",
  "billing.address.country": "US",
  "billing.address.state": "CA",
  "billing.phone.country_code": "+965",
  "billing.phone.number": "55555555",
  "shipping.address.first_name": "Ada",
  "shipping.address.last_name": "Lovelace",
  "shipping.address.line1": "2 Side St",
  "shipping.address.city": "San Francisco",
  "shipping.address.zip": "94105",
  "shipping.address.country": "US",
  "shipping.address.state": "CA",
};

/** Starts a session on a payment element scenario with the payment element mounted. */
export const startPayment = (
  page: Page,
  layout: Layout,
  options: Partial<StartOptions> = {},
): Promise<void> =>
  startSession(page, {
    scenario: "payment-element",
    mode: "payment",
    ...options,
    paymentOptions: { layout, ...options.paymentOptions },
  });

/** The control that chooses a method: a tab, a radio, or an accordion header button. */
function chooser(frame: FrameLocator, layout: Layout, label: string) {
  if (layout === "tabs") return frame.getByRole("tab", { name: label, exact: true });
  if (layout === "list") return frame.getByRole("radio", { name: label, exact: true });
  return frame.getByRole("button", { name: label, exact: true });
}

/** Waits until the control is the chosen one and its form has settled (no projection pending). */
async function expectChosen(frame: FrameLocator, layout: Layout, label: string) {
  const control = chooser(frame, layout, label);
  if (layout === "tabs") await expect(control).toHaveAttribute("aria-selected", "true");
  else if (layout === "list") await expect(control).toBeChecked();
  else await expect(control).toHaveAttribute("aria-expanded", "true");
  await expect(frame.locator('[aria-busy="true"]')).toHaveCount(0);
}

export async function choose(frame: FrameLocator, layout: Layout, label: string): Promise<void> {
  // A radio's input is visually hidden, so a customer clicks its row.
  const target =
    layout === "list"
      ? frame.locator('[data-part="radio"]').filter({ has: chooser(frame, layout, label) })
      : chooser(frame, layout, label);
  await target.click();
  await expectChosen(frame, layout, label);
}

export interface RenderedField {
  readonly id: string;
  /** The renderer's `data-kind` for the field (country, state, bank, email...). */
  readonly kind: string;
}

/** The fields the open form renders, in DOM order, as the renderer marks them. */
const renderedFields = (frame: FrameLocator): Promise<RenderedField[]> =>
  frame.locator("[name][data-kind]").evaluateAll((controls) =>
    controls.map((control) => ({
      id: control.getAttribute("name") ?? "",
      kind: control.getAttribute("data-kind") ?? "",
    })),
  );

/** The ids of the inputs and selects the open form renders. */
export const renderedIds = async (frame: FrameLocator): Promise<string[]> =>
  (await renderedFields(frame)).map((field) => field.id);

/** Fills one field by id: a select takes its option (a bank takes the first one), a text input is typed. */
async function fillField(frame: FrameLocator, { id, kind }: RenderedField): Promise<void> {
  const control = frame.locator(`[name="${id}"]`);
  await expect(control).toBeVisible();
  const tag = await control.evaluate((element) => element.tagName);
  if (tag === "SELECT") {
    if (kind === "bank") {
      const first = await control.locator("option:not([value=''])").first().getAttribute("value");
      await control.selectOption(first ?? "");
    } else await control.selectOption(VALUES[id] ?? "");
    return;
  }
  await control.fill(VALUES[id] ?? "");
}

/**
 * Fills every field the open method asks for that has a value here (and its bank). Countries go first because a state
 * is a text input until its country's list loads, then a select.
 */
/** Waits until the open method panel's form has loaded: it loads after the panel opens, slowly on CI. */
export async function methodFormSettled(frame: FrameLocator): Promise<void> {
  await expect(frame.locator('[aria-busy="false"]').first()).toBeVisible();
  await expect(frame.locator('[aria-busy="true"]')).toHaveCount(0);
}

export async function fillMethod(frame: FrameLocator): Promise<void> {
  await methodFormSettled(frame);
  const fields = await renderedFields(frame);
  for (const field of fields.filter((entry) => entry.kind === "country")) {
    await fillField(frame, field);
  }
  for (const field of fields.filter((entry) => entry.kind !== "country")) {
    if (field.kind === "state") {
      await expect(frame.locator(`[name="${field.id}"]`)).toHaveJSProperty("tagName", "SELECT");
    }
    if (field.kind === "bank" || VALUES[field.id] !== undefined) await fillField(frame, field);
  }
}

/** A recorded confirm body's value at a dotted path. */
/** The own keys of an object value, or none. */
export function keysOf(value: unknown): string[] {
  return typeof value === "object" && value !== null ? Object.keys(value) : [];
}

export function at(body: unknown, path: string): unknown {
  let node: unknown = body;
  for (const key of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = Object.entries(node).find(([name]) => name === key)?.[1];
  }
  return node;
}

/** The mock's method page: approve or decline, which returns to the playground with the outcome. */
async function finishRedirect(
  page: Page,
  link: "Approve payment" | "Decline payment",
): Promise<void> {
  await page.getByRole("link", { name: link }).click();
}

/** Pays the open method: fills its form, pays, and follows the mock's page back to the playground. */
export async function payAndReturn(
  page: Page,
  outcome: "Approve payment" | "Decline payment" = "Approve payment",
): Promise<void> {
  await fillMethod(paymentFrame(page));
  await page.locator("#pay-payment").click();
  await expect(page.getByRole("link", { name: outcome })).toBeVisible();
  await finishRedirect(page, outcome);
}

/** The payment id, read from the list request the SDK sends (the page never shows it). */
export function watchPaymentId(page: Page): () => string {
  let id = "";
  page.on("request", (request) => {
    const match = /^\/payments\/([^/]+)\/client$/.exec(new URL(request.url()).pathname);
    if (match?.[1] !== undefined) id = match[1];
  });
  return () => id;
}

/** Counts the `paymentmethodschange` lines the playground's events log shows. */
export const methodsChanges = (page: Page): Promise<number> =>
  page
    .locator("#session-events")
    .innerText()
    .then((text) => text.split("\n").filter((line) => line === "paymentmethodschange").length);

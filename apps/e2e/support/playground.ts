// Drives the playground page (http://localhost:5252): create a mock payment, start the session, pay.
import { expect, type FrameLocator, type Page } from "@playwright/test";
import * as z from "zod/mini";

export const PLAYGROUND = "http://localhost:5252";

export type MockScenario =
  | "cards"
  | "three-ds"
  | "ddc"
  | "ddc-required"
  | "ddc-timeout"
  | "three-ds-invoke-frictionless"
  | "three-ds-invoke-challenge"
  | "three-ds-invoke-acs-poll"
  | "hidden-iframe"
  | "iframe-redirect"
  | "redirect-inside-popup"
  | "sdk-config-error"
  | "sdk-config-malformed"
  | "sdk-config-slow"
  | "customer"
  | "cards-all-connectors"
  | "billing-required"
  | "billing-required-customer"
  | "billing-required-root-email"
  | "billing-required-multi"
  | "billing-required-saved"
  | "payment-element"
  | "payment-element-saved"
  | "payment-element-cards-only"
  | "payment-element-unlisted"
  | "wallet-three-ds"
  | "wallet-shipping"
  | "wallet-surcharge"
  | "wallet-tax"
  | "wallet-apple-validation-fails";

export interface StartOptions {
  readonly scenario: MockScenario;
  /** Where the playground page is opened; its own origin by default. */
  readonly origin?: string;
  readonly mode?: "card" | "split" | "saved" | "payment";
  readonly locale?: "en" | "ar";
  readonly appearance?: string;
  /** False unchecks "Demo values", so the billing form starts empty and the test types its own. */
  readonly demoValues?: boolean;
  /** The playground's billing UI: the headless form (default) or the address element. */
  readonly billingUi?: "headless" | "address";
  /** The address element's `defaultValues`, by field id (the address billing UI only). */
  readonly addressDefaults?: Readonly<Record<string, string>>;
  /** The payment element's creation options (the "payment" mode). */
  readonly paymentOptions?: Readonly<Record<string, unknown>>;
  /** The payment element pays with the card panel named by the page (`confirm({ paymentMethod: { type: "card" } })`). */
  readonly namesCard?: boolean;
  /** Also shows the express checkout element, created with these options. */
  readonly express?: boolean | Readonly<Record<string, unknown>>;
  readonly customerId?: string;
  /** The mock's merchant server confirms the payment before the session opens (the `handleNextAction` flow). */
  readonly serverConfirm?: boolean;
  /** Seconds until the mock payment expires. */
  readonly sessionExpiry?: number;
  /** The payment's amount (minor units) and currency, when the scenario's wallet session tokens carry a total of their own. */
  readonly charge?: { readonly amount: number; readonly currency: string };
}

/**
 * Creates a payment for the scenario and starts the SDK session, so the pay section is visible.
 * The client secret stays in the page's inputs; nothing here reads or prints it.
 */
export async function startSession(page: Page, options: StartOptions): Promise<void> {
  await page.goto(options.origin ?? PLAYGROUND);
  const sessionForm = page.locator("#session-form");
  // The backends load asynchronously and fill the publishable key and API URL.
  await expect(sessionForm.locator("[name=publishableKey]")).not.toHaveValue("");
  await expect(sessionForm.locator("[name=apiBaseUrl]")).not.toHaveValue("");

  const newPaymentForm = page.locator("#create-form");
  await newPaymentForm.locator("[name=scenario]").selectOption(options.scenario);
  if (options.customerId !== undefined) {
    await newPaymentForm.locator("[name=customerId]").fill(options.customerId);
  }
  if (options.charge !== undefined) {
    await newPaymentForm.locator("[name=amount]").fill(String(options.charge.amount));
    await newPaymentForm.locator("[name=currency]").fill(options.charge.currency);
  }
  if (options.sessionExpiry !== undefined) {
    await newPaymentForm.locator("[name=sessionExpiry]").fill(String(options.sessionExpiry));
  }
  if (options.serverConfirm === true) await newPaymentForm.locator("#server-confirm").check();
  await newPaymentForm.locator("#create").click();
  await expect(sessionForm.locator("[name=clientSecret]")).not.toHaveValue("");

  if (options.mode !== undefined) await page.locator("#mode").selectOption(options.mode);
  if (options.locale !== undefined) {
    await page.locator("#appearance-form [name=locale]").selectOption(options.locale);
  }
  if (options.appearance !== undefined) {
    await page.locator("#appearance-json").fill(options.appearance);
  }
  if (options.paymentOptions !== undefined) {
    await page.locator("#payment-options").fill(JSON.stringify(options.paymentOptions));
  }
  if (options.namesCard === true) await page.locator("#payment-confirm").selectOption("card");
  if (options.billingUi !== undefined) {
    await page.locator("#billing-ui").selectOption(options.billingUi);
  }
  if (options.addressDefaults !== undefined) {
    await page.locator("#address-defaults").fill(JSON.stringify(options.addressDefaults));
  }
  if (options.express !== undefined && options.express !== false) {
    if (options.express !== true) {
      await page.locator("#express-options").fill(JSON.stringify(options.express));
    }
    await page.locator("#express-toggle").check();
  }
  if (options.demoValues === false) await page.locator("#billing-demo").uncheck();
  await sessionForm.getByRole("button", { name: "initPaymentSession()" }).click();
  await expect(page.locator("#pay-section")).toBeVisible();
}

/** The combined card element's frame. */
export const cardFrame = (page: Page): FrameLocator => page.frameLocator("#card iframe");

/** The payment element's own frame: its mount element also holds the wallet strip's frame (the express one) when a wallet is offered. */
export const PAYMENT_IFRAME = '#payment iframe[src*="/payment.html"]';

/** The payment element's frame. */
export const paymentFrame = (page: Page): FrameLocator => page.frameLocator(PAYMENT_IFRAME);

/** The address element's frame; its title is localized. */
export const addressFrame = (page: Page, title = "Billing address"): FrameLocator =>
  page.frameLocator(`iframe[title="${title}"]`);

/** The overlay (3DS challenge or redirect) and the ACS or redirect page nested in it. */
export const overlayFrame = (page: Page): FrameLocator =>
  page.frameLocator('iframe[title="Payment verification"]');
export const overlayDialog = (page: Page) => overlayFrame(page).getByRole("dialog");
export const acsFrame = (page: Page): FrameLocator => overlayFrame(page).frameLocator("iframe");

export const confirmResult = (page: Page) => page.locator("#confirm-result");

/** The playground's billing input for a field id. */
export const billingField = (page: Page, id: string) => page.locator(`[data-field="${id}"]`);

const renderedSchemaOf = z.object({
  complete: z.boolean(),
  dependsOnCountry: z.optional(z.string()),
  fields: z.array(
    z.object({ id: z.string(), kind: z.string(), label: z.string(), required: z.boolean() }),
  ),
});

/** The rendered `fetchFormSchema` JSON, as the page shows it. */
export async function renderedSchema(page: Page): Promise<z.output<typeof renderedSchemaOf>> {
  await expect(page.locator("#billing-schema")).not.toBeEmpty();
  return renderedSchemaOf.parse(
    JSON.parse((await page.locator("#billing-schema").textContent()) ?? "{}"),
  );
}

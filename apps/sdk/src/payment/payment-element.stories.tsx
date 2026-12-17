// Storybook stories for the payment element, through the real model over fixture replies. One story per distinct DOM:
// the three layouts, saved cards with a security code and an expired card, a bank list, the save box, the mandate text,
// the read-only and empty states and an Arabic page. The a11y addon checks each one (the preview fails a violation).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { configureLocale } from "../shared/i18n/intl.js";
import { I18nProvider } from "../shared/i18n/provider.jsx";
import { PaymentElement } from "./payment-element.jsx";
import { setPaymentLocale } from "./payment-text.js";
import { BANK, createFixtureModel, EMAIL, type FixtureConfig } from "./payment.fixtures.js";
import {
  CARD,
  IDEAL,
  KLARNA,
  SAVED_DEFAULT,
  SAVED_EXPIRED,
  SAVED_OTHER,
  view,
} from "./selection/selection.fixtures.js";

function Fixture(config: FixtureConfig) {
  const [{ model, cardInputs }] = useState(() => createFixtureModel(config));
  return (
    <div className="w-96 p-4">
      <PaymentElement model={model} cardInputs={cardInputs} />
    </div>
  );
}

const FIELDS = { ideal: [BANK, EMAIL], klarna: [EMAIL] };
const SAVED = view({ saved: [SAVED_OTHER, SAVED_EXPIRED, SAVED_DEFAULT] });

const meta = {
  title: "payment/PaymentElement",
  component: Fixture,
  args: { view: view(), fields: FIELDS },
} satisfies Meta<typeof Fixture>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Tabs: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("tab", { name: "iDEAL" }));
    await expect(await canvas.findByRole("combobox", { name: "Bank" })).toBeTruthy();
  },
};

export const TabsWithSavedCards: Story = { args: { view: SAVED } };

export const TabsOtherMethodFromSaved: Story = {
  args: { view: SAVED },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Use a different payment method" }),
    );
    await expect(await canvas.findByRole("tab", { name: "Card" })).toBeTruthy();
  },
};

export const Accordion: Story = { args: { options: { layout: "accordion" } } };

export const List: Story = {
  args: {
    view: view({ saved: [SAVED_DEFAULT], methods: [CARD, IDEAL, KLARNA] }),
    options: { layout: "list" },
  },
};

export const SingleMethod: Story = { args: { view: view({ methods: [KLARNA] }) } };

export const Mandate: Story = { args: { view: view({ hasMandate: true }) } };

export const ReadOnly: Story = { args: { options: { readOnly: true } } };

export const Empty: Story = { args: { view: view({ methods: [] }) } };

// The locale and theme are document-wide, so the story sets them in a loader and resets them after.
export const Arabic: Story = {
  loaders: [
    async () => {
      await configureLocale(document, { locale: "ar" });
      await setPaymentLocale("ar");
    },
  ],
  decorators: [(renderStory) => <I18nProvider>{renderStory()}</I18nProvider>],
  play: async () => {
    await expect(document.documentElement.getAttribute("dir")).toBe("rtl");
    await configureLocale(document, {});
    await setPaymentLocale("en");
  },
};

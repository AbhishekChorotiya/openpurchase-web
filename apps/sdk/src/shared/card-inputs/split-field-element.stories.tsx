// Storybook stories for the split field elements: one story per type, a saved-card security code and a failed typing check.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, userEvent, within } from "storybook/test";

import { SplitFieldElement } from "./split-field-element.jsx";

const meta = {
  title: "element/SplitFieldElement",
  component: SplitFieldElement,
  args: { part: "cardNumber", options: {}, onChange: () => undefined, onAdvance: () => undefined },
  render: (args) => (
    <div className="w-72 p-4">
      <SplitFieldElement {...args} />
    </div>
  ),
} satisfies Meta<typeof SplitFieldElement>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CardNumber: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Card number" });
    await userEvent.type(input, "4242424242424242");
    await expect(input).toHaveValue("4242 4242 4242 4242");
  },
};

export const CardExpiry: Story = { args: { part: "cardExpiry" } };

export const CardCvc: Story = { args: { part: "cardCvc", context: { cvcLength: 3 } } };

export const SavedCardCvc: Story = {
  args: { part: "cardCvc", options: { brand: "amex" } },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Security code" });
    await userEvent.type(input, "12345");
    await expect(input).toHaveValue("1234");
  },
};

export const CardholderName: Story = { args: { part: "cardholderName" } };

export const Disabled: Story = { args: { options: { disabled: true } } };

export const IncompleteOnBlur: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Card number" });
    await userEvent.type(input, "4242");
    await fireEvent.blur(input);
    await expect(input).toHaveAttribute("aria-invalid", "true");
  },
};

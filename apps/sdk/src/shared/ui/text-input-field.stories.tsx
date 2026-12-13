// Storybook stories for TextInputField, BrandBadge and FieldGroup.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { message } from "../i18n/intl.js";
import { BrandBadge } from "./brand-badge.jsx";
import { FieldGroup } from "./field-group.jsx";
import { TextInputField, type TextInputFieldProps } from "./text-input-field.jsx";

// Stories type into the field, so it keeps its own value like the card element will.
function ControlledField(args: TextInputFieldProps) {
  const [value, setValue] = useState(args.value);
  return <TextInputField {...args} value={value} onChange={setValue} />;
}

const meta = {
  title: "ui/TextInputField",
  component: TextInputField,
  args: {
    label: message("card.number.label"),
    value: "",
    onChange: () => undefined,
    autoComplete: "cc-number",
    inputMode: "numeric",
    inputProps: { dir: "ltr", placeholder: message("card.number.placeholder") },
  },
  render: (args) => <ControlledField {...args} />,
} satisfies Meta<typeof TextInputField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Card number" });
    await userEvent.type(input, "4242");
    await expect((input as HTMLInputElement).value).toBe("4242");
  },
};

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: message("error.card_number_invalid"), value: "4242" },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Card number" });
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(message("error.card_number_invalid"));
  },
};

export const Disabled: Story = { args: { isDisabled: true } };

export const WithBrandBadge: Story = {
  args: { adornment: <BrandBadge label={message("card.brand.generic")} /> },
};

export const InGroup: Story = {
  render: () => (
    <FieldGroup label={message("card.group.label")}>
      <TextInputField
        className="basis-full"
        label={message("card.number.label")}
        value=""
        onChange={() => undefined}
        adornment={<BrandBadge label={message("card.brand.generic")} />}
      />
      <TextInputField
        className="flex-1"
        label={message("card.expiry.label")}
        value=""
        onChange={() => undefined}
      />
      <TextInputField
        className="flex-1"
        label={message("card.cvc.label")}
        value=""
        onChange={() => undefined}
      />
    </FieldGroup>
  ),
};

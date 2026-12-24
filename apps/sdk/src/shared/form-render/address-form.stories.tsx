// Storybook stories for the address form: a plain form, a US form with its state list, prefilled values and a right-to-left page.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { AddressForm } from "./address-form.jsx";
import { enrichProjection } from "./enrich.js";
import { createProjectionStore } from "./projection-store.js";
import { COUNTRY, field, FIRST, LAST, LINE1, reply, STATE } from "./projection.fixtures.js";
import type { ProjectReply } from "./projection.js";

const CITY = field("city", { kind: "text", label: "City", layout: { row: "r", weight: 1 } });
const ZIP = field("zip", { kind: "text", label: "Postal code", layout: { row: "r", weight: 1 } });

function storeFor(answer: ProjectReply) {
  const store = createProjectionStore({
    request: () => Promise.resolve(answer),
    enrich: enrichProjection,
    locale: () => "en",
    onUnavailable: () => undefined,
  });
  store.refresh();
  return store;
}

const meta = {
  title: "form/AddressForm",
  component: AddressForm,
  args: { options: {}, onChange: () => undefined },
  render: (args) => (
    <div className="w-96 p-4">
      <AddressForm {...args} />
    </div>
  ),
} satisfies Meta<typeof AddressForm>;

export default meta;
type Story = StoryObj<typeof meta>;

const FIELDS = [FIRST, LAST, LINE1, CITY, ZIP, COUNTRY];

export const Default: Story = {
  args: { store: storeFor(reply(FIELDS, {}, { country: "DE" })) },
};

export const UsWithState: Story = {
  args: { store: storeFor(reply([...FIELDS, STATE], { country: "US" }, { country: "US" })) },
  play: async ({ canvasElement }) => {
    const state = await within(canvasElement).findByLabelText("State");
    await expect(state.tagName).toBe("SELECT");
  },
};

export const Prefilled: Story = {
  args: {
    store: storeFor(reply(FIELDS, { first: "Ada", last: "Lovelace" }, { country: "DE" })),
  },
};

export const ShowsErrorAfterBlur: Story = {
  args: { store: storeFor(reply(FIELDS, {}, { country: "DE" })) },
  play: async ({ canvasElement }) => {
    const first = await within(canvasElement).findByLabelText("First name");
    await userEvent.click(first);
    await userEvent.tab();
    await expect(first).toHaveAttribute("aria-invalid", "true");
  },
};

export const RightToLeft: Story = {
  args: { store: storeFor(reply(FIELDS, {}, { country: "DE" })) },
  render: (args) => (
    <div dir="rtl" lang="ar" className="w-96 p-4">
      <AddressForm {...args} />
    </div>
  ),
};

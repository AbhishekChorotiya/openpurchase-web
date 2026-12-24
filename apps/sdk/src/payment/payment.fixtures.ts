// A real payment model over fixture replies, for the element's tests and stories: the view and the projections resolve
// at once, and no request leaves the page. Everything goes through the real store types, not the controller.
import { createRef } from "react";

import { field, projection, reply } from "../shared/form-render/projection.fixtures.js";
import type { RenderField } from "../shared/form-render/projection.js";
import type { CardElementHandle } from "../shared/card-inputs/card-element.jsx";
import type { SplitFieldHandle } from "../shared/card-inputs/split-field-element.jsx";
import type { StripHint } from "../shared/protocol/messages/host/host-payment.js";
import type { PaymentOptions, PaymentView } from "./selection/selection-view.js";
import { createPaymentStore } from "./store/payment-store.js";

export const EMAIL = field("billing.email", { kind: "email", label: "Email" });
export const BANK = field("bank", {
  kind: "bank",
  label: "Bank",
  options: [{ value: "ing" }, { value: "rabobank" }],
});

export interface FixtureConfig {
  readonly view: PaymentView;
  readonly options?: PaymentOptions;
  /** The wallet strip's hint; none: there is no strip. */
  readonly strip?: StripHint;
  /** The fields each method's projection holds, by type; a type not named has none. */
  readonly fields?: Readonly<Record<string, readonly RenderField[]>>;
}

export function createFixtureModel({ view, options = {}, strip, fields = {} }: FixtureConfig) {
  const cardInputs = { card: createRef<CardElementHandle>(), cvc: createRef<SplitFieldHandle>() };
  const model = createPaymentStore({
    requestView: () => Promise.resolve(view),
    requestProject: ({ type }) =>
      Promise.resolve(reply(fields[type] ?? [], {}, { complete: true })),
    enrich: (answer) =>
      Promise.resolve(projection(answer.schema.fields, {}, { complete: answer.schema.complete })),
    locale: () => "en",
    report: () => undefined,
    announce: () => undefined,
    emitChange: () => undefined,
    cardInputs,
  });
  model.setOptions(options);
  if (strip) model.setStrip(strip);
  model.refresh();
  return { model, cardInputs };
}

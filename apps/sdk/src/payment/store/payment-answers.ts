// What the payment frame answers the controller: `payment.collect` freezes it for the selection it answers, and the card or
// the security code is released (`secure_input.collect`) only for that same key.
import { markSensitive } from "@openpurchase/core/lib";
import type { RefObject } from "react";
import type * as z from "zod/mini";

import type { FormModel } from "../../shared/form-render/form-model.js";
import type {
  controllerToPayment,
  SelectionKey,
} from "../../shared/protocol/messages/controller-payment.js";
import type { CardElementHandle } from "../../shared/card-inputs/card-element.jsx";
import type { SplitFieldHandle } from "../../shared/card-inputs/split-field-element.jsx";
import { paymentMessage } from "../payment-text.js";
import { sameKey } from "../selection/reducer.js";
import type { MethodProjections } from "./method-projections.js";
import type { PaymentSnapshot } from "./payment-snapshot.js";

type Requests = (typeof controllerToPayment)["requests"];
export type CollectReply = z.input<Requests["payment.collect"]["response"]>;
export type CollectCardRequest = z.output<Requests["secure_input.collect"]["request"]>;
export type CollectCardReply = z.input<Requests["secure_input.collect"]["response"]>;

/** The card inputs and the saved card's security code input, attached by the UI that renders them. */
export interface CardInputs {
  readonly card: RefObject<CardElementHandle | null>;
  readonly cvc: RefObject<SplitFieldHandle | null>;
}

const NOT_READY = { notReady: true as const };

export function createCollectAnswer({
  current,
  values,
  projections,
  announce,
  reportNothingSelected,
  freeze,
  thaw,
}: {
  current: () => PaymentSnapshot;
  values: FormModel;
  projections: MethodProjections;
  announce: (text: string) => void;
  reportNothingSelected: () => void;
  freeze: (key: SelectionKey) => void;
  thaw: () => void;
}): () => Promise<CollectReply> {
  return async () => {
    const { view, key, effective } = current();
    if (!view) return NOT_READY;
    if (!key) {
      reportNothingSelected();
      announce(paymentMessage("payment.select.required"));
      return { errors: [{ code: "field_required" }] };
    }
    freeze(key);
    // A saved card's entries are neither shown nor validated; its security code goes with `secure_input.collect`.
    if (effective.kind !== "method") {
      return { selection: key, values: markSensitive({}), edited: [], saveRequested: false };
    }
    const { method } = effective;
    const store = projections.forMethod(method);
    const countryId = store.get()?.dependsOnCountry;
    if (countryId !== undefined) projections.countryChanged(method, values.valueOf(countryId));
    await store.settle();
    const projection = store.get();
    if (!projection?.complete) {
      thaw();
      return NOT_READY;
    }
    const { fields } = projection;
    const entries = values.entries(fields);
    // A read-only element is not held to its rules; core still refuses what the method needs.
    const found = current().options.readOnly ? [] : values.validate(fields);
    if (found.length > 0) {
      announce(paymentMessage("payment.errors.summary"));
      thaw();
      return { errors: [...found] };
    }
    return {
      selection: key,
      values: markSensitive(entries),
      edited: values.edited(fields),
      saveRequested: current().isSaveRequested,
    };
  };
}

export function collectCardParts(
  current: PaymentSnapshot,
  cardInputs: CardInputs,
  { selection }: CollectCardRequest,
): CollectCardReply {
  // SECURITY: the card or the code is released only for the selection the frame froze at `payment.collect`.
  // The input on screen must also be the frozen selection's: a list that arrived while frozen may have moved the effective selection to another row.
  if (!sameKey(current.state.frozen, selection) || !sameKey(current.key, selection)) {
    return NOT_READY;
  }
  if (selection.kind === "saved") return cardInputs.cvc.current?.collect() ?? NOT_READY;
  // Only a new card has inputs here; a redirect method has no card inputs to collect.
  return current.effective.kind === "method" && current.effective.method.kind === "card"
    ? (cardInputs.card.current?.collect() ?? NOT_READY)
    : NOT_READY;
}

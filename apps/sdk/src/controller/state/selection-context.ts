// The selection a payment frame is frozen with while a confirm collects the card parts it owns.
// SECURITY: the key can name a saved payment method (the payment token): it never leaves the controller and the frame's own link, and is never logged.
import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";

export interface PaymentFrameSelection {
  readonly frameId: string;
  readonly key: SelectionKey;
}

export interface SelectionContext {
  /** From `payment.collect` (or the explicit choice the host named) until the confirm settles. */
  begin(selection: PaymentFrameSelection): void;
  end(): void;
  current(): PaymentFrameSelection | undefined;
}

export function createSelectionContext(): SelectionContext {
  let selection: PaymentFrameSelection | undefined;
  return {
    begin(next) {
      selection = next;
    },
    end() {
      selection = undefined;
    },
    current: () => selection,
  };
}

// The selection a payment frame is frozen with while a confirm collects the secure parts it owns.
// SECURITY: the key can name a saved payment method (the payment token): it never leaves the controller and the frame's own link, and is never logged.
import type { SelectionKey } from "../../shared/protocol/messages/controller-payment.js";

export interface SecureSelection {
  readonly frameId: string;
  readonly key: SelectionKey;
}

export interface SelectionContext {
  /** From `payment.collect` (or the explicit choice the host named) until the confirm settles. */
  begin(selection: SecureSelection): void;
  end(): void;
  current(): SecureSelection | undefined;
}

export function createSelectionContext(): SelectionContext {
  let selection: SecureSelection | undefined;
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

// Asks the payment frame for the customer's selection and the selected method's entries at confirm, and shows refusals in it.
// SECURITY: the entries are customer data on a sibling link; they are revealed once by the confirm handler and sealed again for the engine. The selection key can hold a payment token: nothing is logged.
import type { Sensitive } from "@openpurchase/core/lib";

import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { FrameRegistry } from "../registry/frame-registry.js";

// The frame waits once for a projection in flight (3 s) and then answers, so a slower answer means a broken frame.
const COLLECT_TIMEOUT_MS = 5000;
const ERRORS_TIMEOUT_MS = 2000;

/** What the frame found wrong; `field` is absent for "select a payment method". */
interface PaymentError {
  readonly field?: string;
  readonly code: "field_required" | "field_invalid";
}

export type CollectedPayment =
  /** The frame is frozen with this selection until `settled`. */
  | {
      readonly kind: "selected";
      readonly frameId: string;
      readonly selection: SelectionKey;
      readonly values: Sensitive<Readonly<Record<string, string>>>;
      readonly edited: readonly string[];
      readonly saveRequested: boolean;
    }
  /** The live frame did not answer (timed out, failed, closed) or had nothing to speak for (no projection settled, no selection). */
  | { readonly kind: "unavailable"; readonly frameId: string }
  /** The frame refused its own entries and already shows why. */
  | { readonly kind: "errors"; readonly errors: readonly PaymentError[]; readonly frameId: string };

export interface PaymentCollect {
  /** Undefined when no payment frame is linked. */
  collect(): Promise<CollectedPayment | undefined>;
  /** Shows the errors in the payment frame (a request, so it has applied them before the loader's focus arrives); false when none is linked. */
  showErrors(errors: readonly (PaymentError & { readonly message: string })[]): Promise<boolean>;
  /** The lists changed under the frame: it asks for its view and projections again. */
  stale(): void;
  /** The confirm is over: the frame thaws. */
  settled(): void;
}

export function createPaymentCollect(options: {
  registry: FrameRegistry;
  nextId: () => string;
}): PaymentCollect {
  const { registry, nextId } = options;
  return {
    async collect() {
      const [frame] = registry.linkedPayments();
      if (frame === undefined) return undefined;
      let answer;
      try {
        answer = await frame.link.request(
          "payment.collect",
          { flowId: nextId() },
          { timeoutMs: COLLECT_TIMEOUT_MS },
        );
      } catch {
        // SECURITY: the cause is dropped. A live frame that timed out or failed is not the same as an empty one.
        return { kind: "unavailable", frameId: frame.frameId };
      }
      if ("notReady" in answer) return { kind: "unavailable", frameId: frame.frameId };
      if ("errors" in answer) {
        return { kind: "errors", errors: answer.errors, frameId: frame.frameId };
      }
      return { kind: "selected", frameId: frame.frameId, ...answer };
    },

    async showErrors(errors) {
      const [frame] = registry.linkedPayments();
      if (frame === undefined) return false;
      await Promise.allSettled([
        frame.link.request(
          "payment.errors",
          { errors: [...errors] },
          { timeoutMs: ERRORS_TIMEOUT_MS },
        ),
      ]);
      return true;
    },

    stale() {
      for (const { link } of registry.linkedPayments()) link.emit("payment.stale", {});
    },

    settled() {
      for (const { link } of registry.linkedPayments()) link.emit("payment.settled", {});
    },
  };
}

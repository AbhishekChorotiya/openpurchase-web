// Sibling-link handler for payment.view: what the payment frame renders, from the engine's snapshot.
// SECURITY: the supported methods and the masked saved list only (no amount, no prefill, no credential); the saved ids are payment tokens and are never logged.
import { findMethodRow } from "@openpurchase/core/api";
import type { AvailablePaymentMethod } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";
import type { Logger } from "@openpurchase/core/telemetry";
import type * as z from "zod/mini";

import type { paymentToController } from "../../shared/protocol/messages/controller-payment.js";

type PaymentViewReply = z.output<
  (typeof paymentToController)["requests"]["payment.view"]["response"]
>;

// The card is the one method with no registry row: its inputs are the frame's own.
const isSupported = ({ category, type }: AvailablePaymentMethod): boolean =>
  (category === "card" && type === "card") || findMethodRow(category, type) !== undefined;

export function createPaymentViewHandler(
  getEngine: () => SessionEngine | undefined,
  logger: Pick<Logger, "log">,
): () => PaymentViewReply {
  let reportedCount = 0;
  return () => {
    const engine = getEngine();
    // Before session.init the frame gets an empty view and asks again when it is told the session is there.
    if (!engine) {
      return { paymentKind: "payment", hasMandate: false, isGuest: false, methods: [], saved: [] };
    }
    const { payment, paymentMethods, savedPaymentMethods } = engine.snapshot.getState();
    const methods = paymentMethods.filter(isSupported);
    // The listed methods the SDK cannot confirm are left out; the count is logged once per change.
    const unsupported = paymentMethods.length - methods.length;
    if (unsupported !== reportedCount) {
      reportedCount = unsupported;
      if (unsupported > 0) logger.log("payment_element.method_unsupported", { count: unsupported });
    }
    return {
      ...(payment.merchantName !== undefined && { merchantName: payment.merchantName }),
      paymentKind: payment.kind,
      ...engine.consentIntent(),
      methods: methods.map(({ cardNetworks, banks, experience, ...rest }) => ({
        ...rest,
        experience: [...experience],
        ...(cardNetworks !== undefined && { cardNetworks: [...cardNetworks] }),
        ...(banks !== undefined && { banks: [...banks] }),
      })),
      saved: [...savedPaymentMethods],
    };
  };
}

// Sibling-link handler for payment.view: what the payment frame renders, from the engine's snapshot.
// SECURITY: the supported methods and the masked saved list only (no amount, no prefill, no credential); the saved ids are payment tokens and are never logged.
import type { SessionEngine } from "@openpurchase/core/session";
import type { Logger } from "@openpurchase/core/telemetry";
import type * as z from "zod/mini";

import type { paymentToController } from "../../shared/protocol/messages/sibling/controller-payment.js";

type PaymentViewReply = z.output<
  (typeof paymentToController)["requests"]["payment.view"]["response"]
>;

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
    // The frame renders the card and the redirect methods; a wallet is the strip's and an unsupported kind is left out.
    // The count of those left out is logged once per change.
    const methods = paymentMethods.flatMap(({ cardNetworks, banks, experience, kind, ...rest }) =>
      kind === "card" || kind === "redirect"
        ? [
            {
              ...rest,
              kind,
              experience: [...experience],
              ...(cardNetworks !== undefined && { cardNetworks: [...cardNetworks] }),
              ...(banks !== undefined && { banks: [...banks] }),
            },
          ]
        : [],
    );
    const unsupported = paymentMethods.length - methods.length;
    if (unsupported !== reportedCount) {
      reportedCount = unsupported;
      if (unsupported > 0) logger.log("payment_element.method_unsupported", { count: unsupported });
    }
    return {
      ...(payment.merchantName !== undefined && { merchantName: payment.merchantName }),
      paymentKind: payment.kind,
      ...engine.consentIntent(),
      methods,
      saved: [...savedPaymentMethods],
    };
  };
}

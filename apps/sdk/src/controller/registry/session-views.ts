// What the controller tells a linked frame about the session: its id and state, and that a payment view is out of date.
import type { SessionSnapshot } from "@openpurchase/core/session";

import type { ElementSiblingLink } from "../../shared/protocol/element-links.js";
import type { FormSiblingLink } from "../../shared/protocol/form-links.js";
import type { PaymentSiblingLink } from "../../shared/protocol/payment-links.js";
import type { FrameRegistry } from "./frame-registry.js";

export function sendView(
  link: ElementSiblingLink,
  snapshot: Pick<SessionSnapshot, "id" | "state">,
): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

export function sendFormView(link: FormSiblingLink, snapshot: SessionSnapshot): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

export function sendPaymentView(link: PaymentSiblingLink, snapshot: SessionSnapshot): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

/** Tells every payment frame its view or the ids the address element claims changed. */
export function sendPaymentStale(registry: FrameRegistry): void {
  for (const { link } of registry.linkedPayments()) link.emit("payment.stale", {});
}

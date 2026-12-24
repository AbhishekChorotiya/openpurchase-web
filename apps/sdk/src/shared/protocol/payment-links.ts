// The links of the payment frame (the payment element). Kept apart from links.ts and form-links.ts so the payment messages land in the chunks of the loader, the controller and the payment frame only.
import { SESSION_VIEW_MAX_BYTES } from "./messages/sibling/controller-element.js";
import { controllerToPayment, paymentToController } from "./messages/sibling/controller-payment.js";
import { FORM_REQUEST_MAX_BYTES } from "./messages/field-values.js";
import { FORM_SCHEMA_MAX_BYTES } from "./messages/form-field.js";
import { hostToPayment, paymentToHost } from "./messages/host/host-payment.js";
import { PRESENTATION_MAX_BYTES } from "./messages/host/presentation.js";
import { createRpcChannel, type RejectedMessage } from "./rpc-channel.js";
import { reviveError } from "./rpc-errors.js";
import { createServingChannel, type ServingChannel } from "./rpc-handler.js";

const PAYMENT_HOST_MAX_BYTES = {
  "element.configure": PRESENTATION_MAX_BYTES,
  "element.update": PRESENTATION_MAX_BYTES,
};
// Both ends of the sibling link use the same caps; replies carry the request type.
const PAYMENT_SIBLING_MAX_BYTES = {
  "payment.view": SESSION_VIEW_MAX_BYTES,
  "form.project": FORM_SCHEMA_MAX_BYTES,
  "payment.collect": FORM_REQUEST_MAX_BYTES,
  "payment.errors": FORM_REQUEST_MAX_BYTES,
  "session.view": SESSION_VIEW_MAX_BYTES,
};

type OnReject = (rejection: RejectedMessage) => void;

// The controller's end of its link to a payment frame. Sibling links (both ends on the SDK origin) may carry Sensitive.
export type PaymentSiblingLink = ServingChannel<
  typeof paymentToController,
  typeof controllerToPayment,
  true
>;

// The loader's end of the link to a payment frame; `createPaymentHostLink` is the frame's end. Host links are NoSensitive.
export function createHostPaymentLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof paymentToHost, typeof hostToPayment>(port, {
    name: "host-payment",
    incoming: paymentToHost,
    outgoing: hostToPayment,
    maxBytesByType: PAYMENT_HOST_MAX_BYTES,
    onReject,
  });
}

export function createPaymentHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToPayment, typeof paymentToHost>(port, {
    name: "host-payment",
    incoming: hostToPayment,
    outgoing: paymentToHost,
    maxBytesByType: PAYMENT_HOST_MAX_BYTES,
    onReject,
  });
}

export function createPaymentSiblingLink(
  port: MessagePort,
  onReject?: OnReject,
): PaymentSiblingLink {
  return createServingChannel(port, {
    name: "controller-payment",
    incoming: paymentToController,
    outgoing: controllerToPayment,
    maxBytesByType: PAYMENT_SIBLING_MAX_BYTES,
    onReject,
    reviveError,
  });
}

export function createControllerPaymentLink(port: MessagePort, onReject?: OnReject) {
  return createServingChannel<typeof controllerToPayment, typeof paymentToController, true>(port, {
    name: "controller-payment",
    incoming: controllerToPayment,
    outgoing: paymentToController,
    maxBytesByType: PAYMENT_SIBLING_MAX_BYTES,
    onReject,
    reviveError,
  });
}

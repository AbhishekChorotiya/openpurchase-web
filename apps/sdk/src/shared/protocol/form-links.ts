// The links of the form frame (the address element). Kept apart from links.ts so the form messages land in the chunks of the loader, the controller and the form frame only, not in the chunk the card frame loads.
import { controllerToForm, formToController } from "./messages/sibling/controller-form.js";
import { FORM_REQUEST_MAX_BYTES } from "./messages/field-values.js";
import { FORM_SCHEMA_MAX_BYTES } from "./messages/form-field.js";
import { formToHost, hostToForm } from "./messages/host/host-form.js";
import { SESSION_VIEW_MAX_BYTES } from "./messages/sibling/controller-element.js";
import { PRESENTATION_MAX_BYTES } from "./messages/host/presentation.js";
import { createRpcChannel, type RejectedMessage } from "./rpc-channel.js";
import { reviveError } from "./rpc-errors.js";
import { createServingChannel, type ServingChannel } from "./rpc-handler.js";

const FORM_HOST_MAX_BYTES = {
  "element.configure": PRESENTATION_MAX_BYTES,
  "element.update": PRESENTATION_MAX_BYTES,
};
// Both ends of the sibling link use the same caps; replies carry the request type.
const FORM_SIBLING_MAX_BYTES = {
  "form.project": FORM_SCHEMA_MAX_BYTES,
  "form.collect": FORM_REQUEST_MAX_BYTES,
  "form.errors": FORM_REQUEST_MAX_BYTES,
  "session.view": SESSION_VIEW_MAX_BYTES,
};

type OnReject = (rejection: RejectedMessage) => void;

// The controller's end of its link to a form frame. Sibling links (both ends on the SDK origin) may carry Sensitive.
export type FormSiblingLink = ServingChannel<
  typeof formToController,
  typeof controllerToForm,
  true
>;

// The loader's end of the link to a form frame; `createFormHostLink` is the frame's end. Host links are NoSensitive.
export function createHostFormLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof formToHost, typeof hostToForm>(port, {
    name: "host-form",
    incoming: formToHost,
    outgoing: hostToForm,
    maxBytesByType: FORM_HOST_MAX_BYTES,
    onReject,
  });
}

export function createFormHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToForm, typeof formToHost>(port, {
    name: "host-form",
    incoming: hostToForm,
    outgoing: formToHost,
    maxBytesByType: FORM_HOST_MAX_BYTES,
    onReject,
  });
}

export function createFormSiblingLink(port: MessagePort, onReject?: OnReject): FormSiblingLink {
  return createServingChannel(port, {
    name: "controller-form",
    incoming: formToController,
    outgoing: controllerToForm,
    maxBytesByType: FORM_SIBLING_MAX_BYTES,
    onReject,
    reviveError,
  });
}

export function createControllerFormLink(port: MessagePort, onReject?: OnReject) {
  return createServingChannel<typeof controllerToForm, typeof formToController, true>(port, {
    name: "controller-form",
    incoming: controllerToForm,
    outgoing: formToController,
    maxBytesByType: FORM_SIBLING_MAX_BYTES,
    onReject,
    reviveError,
  });
}

// The two ends of the loader ↔ controller link. Kept apart from links.ts so the host message schemas (and the form schemas)
// land in the loader and controller chunks only, not in the chunk the element frames share.
import { FORM_REQUEST_MAX_BYTES, FORM_SCHEMA_MAX_BYTES } from "./messages/host-controller-forms.js";
import { controllerToHost, hostToController } from "./messages/host-controller.js";
import { createRpcChannel, type RejectedMessage } from "./rpc-channel.js";

// Replies carry the request type, so each cap bounds both the request and its reply.
const HOST_MAX_BYTES = {
  "form.schema": FORM_SCHEMA_MAX_BYTES,
  "form.validate": FORM_REQUEST_MAX_BYTES,
  "session.confirm": FORM_REQUEST_MAX_BYTES,
};

type OnReject = (rejection: RejectedMessage) => void;

// Named from the loader's side: the loader holds the "controller link", the controller the "host link". Host links are NoSensitive: nothing sealed crosses them.
export function createControllerLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof controllerToHost, typeof hostToController>(port, {
    name: "host-controller",
    incoming: controllerToHost,
    outgoing: hostToController,
    maxBytesByType: HOST_MAX_BYTES,
    onReject,
  });
}

export function createHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToController, typeof controllerToHost>(port, {
    name: "host-controller",
    incoming: hostToController,
    outgoing: controllerToHost,
    maxBytesByType: HOST_MAX_BYTES,
    onReject,
  });
}

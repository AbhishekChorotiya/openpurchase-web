// Factory functions that pair each link's two ends to the same message schemas.
import {
  controllerToElement,
  elementToController,
  SESSION_VIEW_MAX_BYTES,
} from "./messages/sibling/controller-element.js";
import {
  controllerToOverlay,
  overlayToController,
  VIEW_SHOW_MAX_BYTES,
} from "./messages/sibling/controller-overlay.js";
import { elementToHost, hostToElement } from "./messages/host/host-element.js";
import { hostToOverlay, overlayToHost } from "./messages/host/host-overlay.js";
import { PRESENTATION_MAX_BYTES } from "./messages/host/presentation.js";
import { createRpcChannel, type RejectedMessage, type RpcChannel } from "./rpc-channel.js";
import { reviveError } from "./rpc-errors.js";
import { createServingChannel } from "./rpc-handler.js";

const ELEMENT_MAX_BYTES = {
  "element.configure": PRESENTATION_MAX_BYTES,
  "element.update": PRESENTATION_MAX_BYTES,
};
const OVERLAY_MAX_BYTES = { "overlay.configure": PRESENTATION_MAX_BYTES };

type OnReject = (rejection: RejectedMessage) => void;

export type ElementSiblingLink = RpcChannel<
  typeof elementToController,
  typeof controllerToElement,
  true
>;

// The controller's end of its link to the overlay frame.
export type OverlaySiblingLink = RpcChannel<
  typeof overlayToController,
  typeof controllerToOverlay,
  true
>;

// The host ↔ controller link lives in ../host-link/. Sibling links (both ends on the SDK origin) may carry Sensitive.
// The loader's end of the link to an element frame; `createElementHostLink` is the frame's end.
export function createHostElementLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof elementToHost, typeof hostToElement>(port, {
    name: "host-element",
    incoming: elementToHost,
    outgoing: hostToElement,
    maxBytesByType: ELEMENT_MAX_BYTES,
    onReject,
  });
}

export function createElementHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToElement, typeof elementToHost>(port, {
    name: "host-element",
    incoming: hostToElement,
    outgoing: elementToHost,
    maxBytesByType: ELEMENT_MAX_BYTES,
    onReject,
  });
}

export function createElementSiblingLink(
  port: MessagePort,
  onReject?: OnReject,
): ElementSiblingLink {
  return createRpcChannel(port, {
    name: "controller-element",
    incoming: elementToController,
    outgoing: controllerToElement,
    onReject,
    reviveError,
  });
}

export function createControllerSiblingLink(port: MessagePort, onReject?: OnReject) {
  return createServingChannel<typeof controllerToElement, typeof elementToController, true>(port, {
    name: "controller-element",
    incoming: controllerToElement,
    outgoing: elementToController,
    maxBytesByType: { "session.view": SESSION_VIEW_MAX_BYTES },
    onReject,
  });
}

// The loader's end of the link to the overlay frame; `createOverlayHostLink` is the frame's end.
export function createHostOverlayLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof overlayToHost, typeof hostToOverlay>(port, {
    name: "host-overlay",
    incoming: overlayToHost,
    outgoing: hostToOverlay,
    maxBytesByType: OVERLAY_MAX_BYTES,
    onReject,
  });
}

export function createOverlayHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToOverlay, typeof overlayToHost>(port, {
    name: "host-overlay",
    incoming: hostToOverlay,
    outgoing: overlayToHost,
    maxBytesByType: OVERLAY_MAX_BYTES,
    onReject,
  });
}

export function createControllerOverlayLink(
  port: MessagePort,
  onReject?: OnReject,
): OverlaySiblingLink {
  return createRpcChannel(port, {
    name: "controller-overlay",
    incoming: overlayToController,
    outgoing: controllerToOverlay,
    maxBytesByType: { "view.show": VIEW_SHOW_MAX_BYTES },
    onReject,
  });
}

export function createOverlayControllerLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof controllerToOverlay, typeof overlayToController, true>(port, {
    name: "controller-overlay",
    incoming: controllerToOverlay,
    outgoing: overlayToController,
    maxBytesByType: { "view.show": VIEW_SHOW_MAX_BYTES },
    onReject,
  });
}

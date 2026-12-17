// The controller's links to its sibling frames: element frames, the address frame, the payment frame and the overlay frame.
import type { PaymentSessionSnapshot } from "@openpurchase/core/public";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import { acceptSiblingLinks } from "../shared/protocol/handshake.js";
import { createFormSiblingLink, type FormSiblingLink } from "../shared/protocol/form-links.js";
import {
  createPaymentSiblingLink,
  type PaymentSiblingLink,
} from "../shared/protocol/payment-links.js";
import {
  createControllerOverlayLink,
  createElementSiblingLink,
  type ElementSiblingLink,
} from "../shared/protocol/element-links.js";
import { type FrameBootParams } from "../shared/protocol/boot-params.js";
import { type RejectedMessage } from "../shared/protocol/rpc-channel.js";
import type { EngineHolder } from "./engine-holder.js";
import { createFormProjectHandler } from "./handlers/form-project.js";
import { createMethodProjectHandler } from "./handlers/method-project.js";
import { createPaymentViewHandler } from "./handlers/payment-view.js";
import type { CvcContext } from "./state/cvc-context.js";
import type { FrameRegistry } from "./registry/frame-registry.js";
import type { OverlayRegistry } from "./registry/overlay-registry.js";

interface SiblingLinkDeps {
  sdkOrigin: string;
  logger: Logger;
  registry: FrameRegistry;
  overlayRegistry: OverlayRegistry;
  cvcContext: CvcContext;
  engineHolder: EngineHolder;
  reportRejection: (rejection: RejectedMessage) => void;
  /** Takes the link of one wallet page of an announced express frame (wallet-links.ts). */
  linkWallet: (frameId: string, wallet: string, port: MessagePort) => void;
}

const isOverlayFrameId = (frameId: string): boolean => frameId.startsWith("ov_");

export function sendView(link: ElementSiblingLink, snapshot: PaymentSessionSnapshot): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

export function sendFormView(link: FormSiblingLink, snapshot: PaymentSessionSnapshot): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

export function sendPaymentView(link: PaymentSiblingLink, snapshot: PaymentSessionSnapshot): void {
  link.emit("session.view", { sessionId: snapshot.id, state: snapshot.state });
}

/** Tells every payment frame its view or the ids the address element claims changed. */
export function sendPaymentStale(registry: FrameRegistry): void {
  for (const { link } of registry.linkedPayments()) link.emit("payment.stale", {});
}

/** Accepts the links frames announce, and returns the handle that forgets a frame's nonce. */
export function startSiblingLinks(
  boot: FrameBootParams,
  deps: SiblingLinkDeps,
): ReturnType<typeof acceptSiblingLinks> {
  return acceptSiblingLinks(boot, {
    sdkOrigin: deps.sdkOrigin,
    isExpected: (frameId, wallet) => isExpectedFrame(frameId, wallet, deps),
    onLink: ({ frameId, wallet, port }) => {
      // Only a wallet frame's hello can name a wallet (`isExpectedFrame`).
      if (wallet !== undefined) deps.linkWallet(frameId, wallet, port);
      else if (isOverlayFrameId(frameId)) linkOverlay(frameId, port, deps);
      else if (deps.registry.isForm(frameId)) linkForm(frameId, port, deps);
      else if (deps.registry.isPayment(frameId)) linkPayment(frameId, port, deps);
      else linkElement(frameId, port, deps);
    },
  });
}

function isExpectedFrame(
  frameId: string,
  wallet: string | undefined,
  { registry, overlayRegistry, logger }: SiblingLinkDeps,
): boolean {
  // SECURITY: one link per announced wallet page; a second hello never replaces the first, and no other frame names a wallet.
  if (registry.isWallet(frameId)) {
    return wallet !== undefined && registry.canLinkWallet(frameId, wallet);
  }
  if (wallet !== undefined) return false;
  if (!isOverlayFrameId(frameId)) return registry.isExpected(frameId);
  const canLink = overlayRegistry.canLink(frameId);
  // SECURITY: one link per announcement; a second hello for the same id never replaces the first.
  if (!canLink) logUnexpectedOverlayHello(logger);
  return canLink;
}

// `RejectedMessage` has no `unexpected_frame` reason, so this event is logged directly.
function logUnexpectedOverlayHello(logger: Logger): void {
  logger.log(
    "security.message_rejected",
    {
      channel: safe("controller-overlay"),
      type: safe("link.hello"),
      reason: safe("unexpected_frame"),
    },
    "WARN",
  );
}

function linkOverlay(
  frameId: string,
  port: MessagePort,
  { overlayRegistry, reportRejection }: SiblingLinkDeps,
): void {
  overlayRegistry.link(frameId, createControllerOverlayLink(port, reportRejection));
}

function linkElement(
  frameId: string,
  port: MessagePort,
  { registry, cvcContext, engineHolder, reportRejection }: SiblingLinkDeps,
): void {
  const link = createElementSiblingLink(port, reportRejection);
  // A new link for a known frame means it reloaded: the registry closes the dead one.
  registry.link(frameId, link);
  link.on("field.state", (state) => {
    cvcContext.onFieldState(frameId, state);
  });
  const frame = registry.linked().find((linked) => linked.frameId === frameId);
  if (frame) cvcContext.sendTo(frame);
  const engine = engineHolder.get();
  if (engine) sendView(link, engine.snapshot.getState());
}

function linkForm(
  frameId: string,
  port: MessagePort,
  { registry, engineHolder, reportRejection }: SiblingLinkDeps,
): void {
  const link = createFormSiblingLink(port, reportRejection);
  registry.linkForm(frameId, link);
  link.handle(
    "form.project",
    createFormProjectHandler(engineHolder.get, (ids) => {
      // The payment frame leaves out what the address element renders, so it asks again when that changes.
      if (registry.setClaim(frameId, ids)) sendPaymentStale(registry);
    }),
  );
  const engine = engineHolder.get();
  if (engine) sendFormView(link, engine.snapshot.getState());
}

function linkPayment(
  frameId: string,
  port: MessagePort,
  { registry, engineHolder, logger, reportRejection }: SiblingLinkDeps,
): void {
  const link = createPaymentSiblingLink(port, reportRejection);
  registry.linkPayment(frameId, link);
  link.handle("payment.view", createPaymentViewHandler(engineHolder.get, logger));
  link.handle(
    "form.project",
    createMethodProjectHandler(engineHolder.get, () => registry.claimedIds()),
  );
  const engine = engineHolder.get();
  if (engine) sendPaymentView(link, engine.snapshot.getState());
}

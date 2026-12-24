// Host-link handler for session.init: creates the one session engine of this frame and publishes its snapshots.
import {
  createSessionEngine,
  deriveSessionEvents,
  type SessionEngine,
} from "@openpurchase/core/session";
import type { PaymentSessionSnapshot } from "@openpurchase/core/public";
import type { Logger } from "@openpurchase/core/telemetry";

import { OpFailure } from "../../shared/protocol/rpc-handler.js";
import type { createHostLink } from "../../shared/host-link/links.js";
import { createBasePorts } from "../ports/base-ports.js";
import { createClientInfo } from "../state/client-info.js";
import type { EngineHolder } from "../state/engine-holder.js";
import { createErrorMessages } from "../messages/error-messages.js";
import { createNextActionHost } from "../ports/next-action-host.js";
import { browserClock } from "../ports/browser-ports.js";
import type { OverlayPresenter } from "../providers/overlay-presenter.js";
import { createElementSecureInput } from "../providers/element-secure-input.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import type { SelectionContext } from "../state/selection-context.js";
import { sendFormView, sendPaymentView, sendView } from "../registry/session-views.js";
import { assertAllowedApiOrigin } from "./assert-allowed-api-origin.js";

interface InitRequest {
  publishableKey: string;
  clientSecret?: string | undefined;
  sdkAuthorization?: string | undefined;
  apiBaseUrl: string;
  locale: string;
}

export interface SessionInitDependencies {
  host: Pick<ReturnType<typeof createHostLink>, "emit" | "request">;
  presenter: OverlayPresenter;
  registry: FrameRegistry;
  /** The selection a payment frame is frozen with; the secure input provider reads it. */
  selections: SelectionContext;
  engineHolder: EngineHolder;
  /** Throws when this frame already took a credential (an earlier session.init or a retrieve). */
  claimCredential: (message: string) => void;
  nextId: () => string;
  logger: Logger;
  sdkOrigin: string;
  /** The merchant page's origin, for `x-merchant-domain`. */
  hostOrigin: string;
  /** The form texts of the session locale; read on each form failure. */
  formMessages: (code: "field_required" | "field_invalid") => string;
}

export function createSessionInitHandler(
  dependencies: SessionInitDependencies,
): (request: InitRequest) => Promise<PaymentSessionSnapshot> {
  const {
    host,
    presenter,
    registry,
    selections,
    engineHolder,
    claimCredential,
    nextId,
    logger,
    sdkOrigin,
    hostOrigin,
    formMessages,
  } = dependencies;
  return async (request) => {
    // One engine per frame: a second engine would leak and mix its snapshots with the first.
    claimCredential("session.init was already called, or this frame retrieved a payment.");
    assertAllowedApiOrigin(request.apiBaseUrl, "OpenPurchase");
    const result = await createSessionEngine({
      publishableKey: request.publishableKey,
      credential: {
        clientSecret: request.clientSecret,
        sdkAuthorization: request.sdkAuthorization,
      },
      apiBaseUrl: request.apiBaseUrl,
      locale: request.locale,
      client: createClientInfo(hostOrigin),
      ports: {
        ...createBasePorts(),
        host: createNextActionHost({ link: host, clock: browserClock, logger, sdkOrigin }),
        presenter,
      },
      canUseLocalHttp: __OP_ALLOW_LOCAL_API__,
      walletEnvironment: __OP_WALLET_ENVIRONMENT__,
      sdkOrigin,
      nextId,
      logger,
      formMessages,
      secureInput: createElementSecureInput({
        registry,
        selections,
        nextId,
        messages: createErrorMessages(request.locale),
        onInvalid: (frameId) => {
          host.emit("frame.focus", { frameId });
        },
      }),
    });
    // The `OpError` crosses the link as a value and rejects initPaymentSession.
    if (!result.ok) throw new OpFailure(result.error);
    engineHolder.set({ kind: "payment", engine: result.value });
    publishSnapshots(result.value, host, registry);
    return result.value.snapshot.getState();
  };
}

/**
 * Sends every snapshot to the host, then the typed events it derives (the wire carries only the type), then the
 * session view to each linked element frame. The order is the contract: the loader's mirror holds the new snapshot
 * before any event arrives, and the link is FIFO.
 */
function publishSnapshots(
  engine: SessionEngine,
  host: Pick<ReturnType<typeof createHostLink>, "emit">,
  registry: FrameRegistry,
): void {
  engine.snapshot.subscribe((snapshot, previous) => {
    host.emit("session.snapshot", snapshot);
    for (const { type } of deriveSessionEvents(previous, snapshot)) {
      host.emit("session.event", { type });
      // The address frame asks for a projection again, the payment frame for its view and its projections.
      if (type === "paymentmethodschange") {
        for (const { link } of registry.linkedForms()) link.emit("form.stale", {});
        for (const { link } of registry.linkedPayments()) link.emit("payment.stale", {});
      }
    }
    for (const { link } of registry.linked()) sendView(link, snapshot);
    for (const { link } of registry.linkedForms()) sendFormView(link, snapshot);
    for (const { link } of registry.linkedPayments()) sendPaymentView(link, snapshot);
  });
}

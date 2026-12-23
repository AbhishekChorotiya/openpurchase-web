// Host-link handler for session.initMethod: creates the one tokenization engine of this frame and publishes its snapshots.
import {
  createTokenizationEngine,
  derivePaymentMethodSessionEvents,
} from "@openpurchase/core/session";
import type { PaymentMethodSessionSnapshot } from "@openpurchase/core/public";
import type { TokenizationEngine } from "@openpurchase/core/session";
import type { Logger } from "@openpurchase/core/telemetry";

import { OpFailure } from "../../shared/protocol/rpc-handler.js";
import type { createHostLink } from "../../shared/host-link/links.js";
import { createBasePorts } from "../ports/base-ports.js";
import type { EngineHolder } from "../state/engine-holder.js";
import { createErrorMessages } from "../messages/error-messages.js";
import { createElementSecureInput } from "../providers/element-secure-input.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import type { SelectionContext } from "../state/selection-context.js";
import { sendView } from "../registry/session-views.js";
import { assertAllowedApiOrigin } from "./assert-allowed-api-origin.js";

// The API version segment of a payment-method session's routes. One value for every environment until the sandbox
// confirms it (gate G1 of the roadmap); the mock serves the same one.
const PATH_PREFIX = "v2";

interface InitMethodRequest {
  publishableKey: string;
  sdkAuthorization: string;
  apiBaseUrl: string;
  locale: string;
}

interface SessionInitMethodDependencies {
  host: Pick<ReturnType<typeof createHostLink>, "emit">;
  registry: FrameRegistry;
  /** Nothing is selected in a payment-method session; the secure input provider reads it all the same. */
  selections: SelectionContext;
  engineHolder: EngineHolder;
  /** Throws when this frame already took a credential (an earlier session.init or a retrieve). */
  claimCredential: (message: string) => void;
  nextId: () => string;
  logger: Logger;
}

export function createSessionInitMethodHandler(
  dependencies: SessionInitMethodDependencies,
): (request: InitMethodRequest) => Promise<PaymentMethodSessionSnapshot> {
  const { host, registry, selections, engineHolder, claimCredential, nextId, logger } =
    dependencies;
  return async (request) => {
    // One engine per frame: a second engine would leak and mix its snapshots with the first.
    claimCredential(
      "session.initMethod was already called, or this frame took another credential.",
    );
    assertAllowedApiOrigin(request.apiBaseUrl, "OpenPurchase");
    const result = await createTokenizationEngine({
      publishableKey: request.publishableKey,
      credential: { sdkAuthorization: request.sdkAuthorization },
      apiBaseUrl: request.apiBaseUrl,
      pathPrefix: PATH_PREFIX,
      locale: request.locale,
      ports: createBasePorts(),
      nextId,
      logger,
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
    // The `OpError` crosses the link as a value and rejects initPaymentMethodSession.
    if (!result.ok) throw new OpFailure(result.error);
    engineHolder.set({ kind: "tokenization", engine: result.value });
    publishSnapshots(result.value, host, registry);
    return result.value.snapshot.getState();
  };
}

// Snapshot first, then the `expire` event it may derive, then the view to each element frame: the same order as a payment
// session, so the loader's mirror holds the new snapshot before the event arrives.
function publishSnapshots(
  engine: TokenizationEngine,
  host: Pick<ReturnType<typeof createHostLink>, "emit">,
  registry: FrameRegistry,
): void {
  engine.snapshot.subscribe((snapshot, previous) => {
    host.emit("session.methodSnapshot", snapshot);
    for (const { type } of derivePaymentMethodSessionEvents(previous, snapshot)) {
      host.emit("session.event", { type });
    }
    for (const { link } of registry.linked()) sendView(link, snapshot);
  });
}

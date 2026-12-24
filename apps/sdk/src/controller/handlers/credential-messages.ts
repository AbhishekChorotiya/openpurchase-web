// The host messages that hand this frame a credential: session.init, session.initMethod and payment.retrieve. One claim
// covers all three, so a frame takes one credential for its life.
import { retrievePayment } from "@openpurchase/core/session";

import type { createHostLink } from "../../shared/host-link/links.js";
import { isAllowedApiOrigin } from "../../shared/url/api-origin.js";
import { createBasePorts } from "../ports/base-ports.js";
import { createClientInfo } from "../state/client-info.js";
import { createCredentialClaim } from "./credential-claim.js";
import { createPaymentRetrieveHandler } from "./payment-retrieve.js";
import { createSessionInitHandler, type SessionInitDependencies } from "./session-init.js";
import { createSessionInitMethodHandler } from "./session-init-method.js";

interface CredentialDependencies extends Omit<SessionInitDependencies, "host" | "claimCredential"> {
  /** Told the locale of the payment session once it is created. */
  onSessionLocale: (locale: string) => void;
}

export function handleCredentialMessages(
  host: ReturnType<typeof createHostLink>,
  { onSessionLocale, ...dependencies }: CredentialDependencies,
): void {
  const { registry, selections, engineHolder, nextId, logger, hostOrigin } = dependencies;
  const claimCredential = createCredentialClaim();
  const initSession = createSessionInitHandler({ ...dependencies, host, claimCredential });
  host.handle("session.init", async (request) => {
    const snapshot = await initSession(request);
    onSessionLocale(request.locale);
    return snapshot;
  });

  host.handle(
    "session.initMethod",
    createSessionInitMethodHandler({
      host,
      registry,
      selections,
      engineHolder,
      claimCredential,
      nextId,
      logger,
    }),
  );

  // SECURITY: a credential-carrying message like session.init; the shared claim keeps it to one use per frame.
  host.handle(
    "payment.retrieve",
    createPaymentRetrieveHandler({
      claimCredential: () => {
        claimCredential(
          "payment.retrieve needs a fresh frame: this one already took a credential.",
        );
      },
      isAllowedApiOrigin,
      retrieve: retrievePayment,
      base: {
        client: createClientInfo(hostOrigin),
        ports: createBasePorts(),
        nextId,
        logger,
      },
    }),
  );
}

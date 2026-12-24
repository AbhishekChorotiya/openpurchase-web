// Hidden controller frame: owns the credential and the session engine.
import { createLogger, type Logger, safe } from "@openpurchase/core/telemetry";
import { createIdGenerator } from "@openpurchase/core/runtime";

import { acceptHostLink } from "../shared/protocol/handshake.js";
import { type FrameBootParams, parseBootParams } from "../shared/protocol/boot-params.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createHostLink } from "../shared/host-link/links.js";
import { createEngineHolder } from "./state/engine-holder.js";
import { browserClock, browserRandom } from "./ports/browser-ports.js";
import { handleCredentialMessages } from "./handlers/credential-messages.js";
import { createFormSchemaHandler } from "./handlers/form-schema.js";
import { createFormValidateHandler } from "./handlers/form-validate.js";
import { createSessionConfirmHandler } from "./handlers/session-confirm.js";
import { requireEngine } from "./handlers/require-engine.js";
import { createSessionNextActionHandler } from "./handlers/session-next-action.js";
import { createSessionRefreshHandler } from "./handlers/session-refresh.js";
import { createSessionTokenizeHandler } from "./handlers/session-tokenize.js";
import { createErrorMessages } from "./messages/error-messages.js";
import { createFormLabels } from "./messages/form-labels.js";
import { createSheetLabels } from "./messages/payment-labels.js";
import { createFormCollect } from "./providers/form-collect.js";
import { createPaymentCollect } from "./providers/payment-collect.js";
import { createOverlayPresenter } from "./providers/overlay-presenter.js";
import { createCvcContext } from "./state/cvc-context.js";
import { createFrameRegistry } from "./registry/frame-registry.js";
import { createOverlayRegistry } from "./registry/overlay-registry.js";
import { createSelectionContext } from "./state/selection-context.js";
import { startSiblingLinks } from "./links/sibling-links.js";
import { sendPaymentStale } from "./registry/session-views.js";
import { startWalletLinks } from "./wallets/start-wallet-links.js";
import { createTelemetryTransport, noTelemetry } from "./ports/telemetry-transport.js";

const bootParams = parseBootParams(location.hash);
if (bootParams?.runtime === "controller") startController(bootParams);

function startController(boot: FrameBootParams): void {
  const sdkOrigin = location.origin;
  const nextId = createIdGenerator({ clock: browserClock, random: browserRandom });
  const logger = createControllerLogger(nextId());
  // SECURITY: a frame's type is whatever the host announced with `frame.expect`; never what a frame says about itself.
  const registry = createFrameRegistry();
  const overlayRegistry = createOverlayRegistry();
  const cvcContext = createCvcContext(registry);
  const selections = createSelectionContext();
  const engineHolder = createEngineHolder();

  const reportRejection = ({ channel, type, reason }: RejectedMessage): void => {
    logger.log(
      "security.message_rejected",
      { channel: safe(channel), type: safe(type), reason: safe(reason) },
      "WARN",
    );
  };

  watchPageHide(logger);

  // Made with the host link; a wallet frame is announced through it, so none can link before it is set.
  let walletLinks: ReturnType<typeof startWalletLinks> | undefined;
  const siblingLinks = startSiblingLinks(boot, {
    sdkOrigin,
    logger,
    registry,
    overlayRegistry,
    cvcContext,
    engineHolder,
    reportRejection,
    linkWallet: (frameId, wallet, port) => {
      walletLinks?.link(frameId, wallet, port);
    },
  });

  void linkToHost();

  async function linkToHost(): Promise<void> {
    let port: MessagePort;
    try {
      port = await acceptHostLink(boot);
    } catch {
      logger.log(
        "security.host_origin_mismatch",
        { "openpurchase.runtime": safe("controller") },
        "WARN",
      );
      return;
    }
    const host = createHostLink(port, reportRejection);
    const presenter = createOverlayPresenter({ host, registry: overlayRegistry });

    // Form texts follow the locale of the session that was created; English until then.
    let formMessages = createFormLabels("en");
    let errorMessages = createErrorMessages("en");
    let sheetLabels = createSheetLabels("en");
    handleCredentialMessages(host, {
      presenter,
      registry,
      selections,
      engineHolder,
      nextId,
      logger,
      sdkOrigin,
      hostOrigin: boot.hostOrigin,
      formMessages: (code) => formMessages.error(code),
      onSessionLocale: (locale) => {
        formMessages = createFormLabels(locale);
        errorMessages = createErrorMessages(locale);
        sheetLabels = createSheetLabels(locale);
      },
    });

    host.handle("overlay.expect", ({ frameId }) => {
      overlayRegistry.expect(frameId);
      return {};
    });

    host.handle("frame.expect", ({ frameId, elementType, isSavedCvc, wallets = [], ...intent }) => {
      if (elementType === "address") registry.expectForm(frameId);
      else if (elementType === "expressCheckout") {
        registry.expectWallet(frameId, wallets);
        walletLinks?.expect(frameId, { wallets, ...intent });
      } else if (elementType === "payment") registry.expectPayment(frameId);
      else registry.expect(frameId, { type: elementType, isSavedCvc });
      return {};
    });

    // After `frame.expect`: the loader announces the express frame before the frame sends link C.
    walletLinks = startWalletLinks({
      registry,
      host,
      engineHolder,
      labels: () => sheetLabels,
      messages: (code) => errorMessages(code),
      logger,
      reportRejection,
    });

    host.handle(
      "session.confirm",
      createSessionConfirmHandler({
        getEngine: engineHolder.get,
        registry,
        forms: createFormCollect({ registry, nextId }),
        payments: createPaymentCollect({ registry, nextId }),
        selections,
        logger,
        messages: (code) => errorMessages(code),
        formMessages: (code) => formMessages.error(code),
        focusFrame: (frameId) => {
          host.emit("frame.focus", { frameId });
        },
        onSettled: () => {
          presenter.release();
        },
        onCollecting: (isCollecting) => {
          walletLinks?.setCollecting(isCollecting);
        },
      }),
    );

    // A value in every case: a hold that ended or was used answers `requires_payment_method`.
    host.handle("wallet.resume", ({ holdId }) =>
      requireEngine(engineHolder.get, "wallet.resume").wallets.resume(holdId, {}),
    );
    host.on("wallet.collect", ({ frameId, collect }) => {
      walletLinks?.collect(frameId, collect);
    });
    host.handle(
      "session.nextAction",
      createSessionNextActionHandler(engineHolder.get, () => {
        presenter.release();
      }),
    );
    host.handle("session.tokenize", createSessionTokenizeHandler(engineHolder.getTokenization));
    host.handle("session.refresh", createSessionRefreshHandler(engineHolder.getAny));
    host.handle(
      "form.schema",
      createFormSchemaHandler(engineHolder.get, () => formMessages),
    );
    host.handle(
      "form.validate",
      createFormValidateHandler(engineHolder.get, () => formMessages),
    );

    host.on("frame.gone", ({ frameId }) => {
      siblingLinks.forget(frameId);
      walletLinks?.forget(frameId);
      overlayRegistry.forget(frameId);
      const isForm = registry.isForm(frameId);
      const gone = registry.forget(frameId);
      // The ids the address element rendered are the payment frame's to render now.
      if (isForm) sendPaymentStale(registry);
      if (gone?.type === "cardNumber") cvcContext.clear();
    });
  }
}

// Telemetry must survive the page going away.
function watchPageHide(logger: Logger): void {
  const flushOnHide = (): void => {
    if (document.visibilityState === "hidden") logger.flush({ isUnloading: true });
  };
  document.addEventListener("visibilitychange", flushOnHide);
  window.addEventListener("pagehide", () => {
    logger.flush({ isUnloading: true });
  });
}

function createControllerLogger(sessionId: string): Logger {
  return createLogger({
    clock: browserClock,
    random: browserRandom,
    transport: __OP_TELEMETRY_ENDPOINT__
      ? createTelemetryTransport(__OP_TELEMETRY_ENDPOINT__)
      : noTelemetry,
    sessionId,
    level: "INFO",
    resource: {
      "service.name": "openpurchase-web",
      "service.version": __OP_VERSION__,
      "telemetry.sdk.language": "webjs",
    },
  });
}

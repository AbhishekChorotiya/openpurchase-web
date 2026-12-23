// Overlay frame runtime: links to the loader and the controller, then renders each view the controller shows.
import type { PresenterOutcome } from "@openpurchase/core/ports";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { configureLocale } from "../shared/i18n/intl.js";
import { I18nProvider } from "../shared/i18n/provider.jsx";
import { type PresentationPayload, readPresentation } from "../shared/i18n/presentation.js";
import { setDocumentLocale } from "../shared/i18n/resolve.js";
import { acceptHostLink, connectToController } from "../shared/protocol/handshake.js";
import { createDeferred } from "../shared/frame/deferred.js";
import {
  capWarnings,
  createPresentationApplier,
  waitForFirstPresentation,
} from "../shared/frame/presentation-apply.js";
import {
  createOverlayControllerLink,
  createOverlayHostLink,
} from "../shared/protocol/element-links.js";
import { type FrameBootParams, parseBootParams } from "../shared/protocol/boot-params.js";
import { createEscapeBus } from "./escape-bus.js";
import { OverlayView } from "./overlay-view.jsx";
import { withReactAriaPressableStyle } from "../shared/workarounds/with-react-aria-pressable-style.js";

const bootParams = parseBootParams(location.hash);
const mountNode = document.getElementById("root");

if (bootParams?.runtime === "overlay" && mountNode) {
  void startOverlay(bootParams, mountNode);
}

async function startOverlay(boot: FrameBootParams, rootNode: HTMLElement): Promise<void> {
  if (boot.locale) setDocumentLocale(document, boot.locale);
  const themeModule = import("../shared/theme/theme-applier.js");
  const [hostPort, controllerPort] = await Promise.all([
    acceptHostLink(boot),
    connectToController(boot, { sdkOrigin: location.origin }),
  ]);
  const host = createOverlayHostLink(hostPort);
  const controller = createOverlayControllerLink(controllerPort);
  withReactAriaPressableStyle(document);
  const root = createRoot(rootNode);
  const applyPresentation = createPresentationApplier<PresentationPayload>({
    applyLocale: (next) => configureLocale(document, next),
    createTheme: async () => (await themeModule).createThemeApplier(document, __OP_FONT_ORIGINS__),
  });
  let applying: Promise<void> = Promise.resolve();
  const firstApplied = createDeferred();
  const escapeBus = createEscapeBus();

  // The loader sends the whole presentation on every change, so each message replaces the last.
  host.on("overlay.configure", (payload) => {
    const next = readPresentation(payload);
    applying = applying.then(async () => {
      const issues = await applyPresentation(next, {
        shouldApplyLocale: true,
        shouldApplyTheme: true,
      });
      // SECURITY: names only, never merchant values.
      for (const warning of capWarnings(issues)) console.warn(`OpenPurchase: ${warning}`);
      firstApplied.resolve();
    });
  });

  host.on("overlay.escape", () => {
    escapeBus.emit();
  });

  // The controller may show another view on a later hop: a new key replaces the old one, frame and all.
  let shown = 0;
  controller.on("view.show", (view) => {
    shown += 1;
    const handleOutcome = (outcome: PresenterOutcome): void => {
      controller.emit("view.outcome", outcome);
    };
    flushSync(() => {
      root.render(
        createElement(
          I18nProvider,
          null,
          createElement(OverlayView, {
            key: shown,
            view,
            onOutcome: handleOutcome,
            subscribeEscape: escapeBus.subscribe,
          }),
        ),
      );
    });
  });

  // Both listeners are registered first: the loader shows the dialog and the controller sends the view after this.
  // The dialog also waits for the first presentation, so it never opens unthemed or in the wrong language.
  await waitForFirstPresentation(firstApplied.promise);
  host.emit("overlay.ready", {});
}

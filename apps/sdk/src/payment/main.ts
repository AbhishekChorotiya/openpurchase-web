// Payment frame runtime: links to the host and the controller, then renders the payment element once the session is ready.
import { createElement, createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { announce } from "../shared/a11y/live-region.js";
import { createDeferred } from "../shared/frame/deferred.js";
import { openFrameLinks } from "../shared/frame/open-frame-links.js";
import { createVisibleFrame } from "../shared/frame/visible-frame.js";
import { setAddressLocale } from "../shared/form-render/address-catalog.js";
import { enrichProjection } from "../shared/form-render/enrich.js";
import { I18nProvider } from "../shared/i18n/provider.jsx";
import { currentLocaleTag } from "../shared/i18n/intl.js";
import { resolveCatalogLocale } from "../shared/i18n/resolve.js";
import { type FrameBootParams, parseBootParams } from "../shared/protocol/boot-params.js";
import {
  createControllerPaymentLink,
  createPaymentHostLink,
} from "../shared/protocol/payment-links.js";
import type { CardElementHandle } from "../shared/card-inputs/card-element.jsx";
import type { SplitFieldHandle } from "../shared/card-inputs/split-field-element.jsx";
import { setPaymentLocale } from "./payment-text.js";
import { PaymentElement, type PaymentElementHandle } from "./payment-element.jsx";
import { createPaymentStore } from "./store/payment-store.js";
import { withReactAriaPressableStyle } from "../shared/workarounds/with-react-aria-pressable-style.js";

// The engine waits up to 11 s for the field configuration, so a projection may take that long.
const PROJECT_TIMEOUT_MS = 15_000;
const VIEW_TIMEOUT_MS = 5000;

const bootParams = parseBootParams(location.hash);
const mountNode = document.getElementById("root");

// SECURITY: the page chooses the fragment, so only a boot that names the payment runtime renders the payment element.
if (bootParams?.runtime === "payment" && mountNode) {
  void startPayment(bootParams, mountNode);
}

async function startPayment(boot: FrameBootParams, rootNode: HTMLElement): Promise<void> {
  const { hostPort, controllerPort, createTheme } = await openFrameLinks(boot);
  const host = createPaymentHostLink(hostPort);
  const controller = createControllerPaymentLink(controllerPort);
  // The frame renders after the loader's options, so merchant defaults are in the first render.
  const optionsReceived = createDeferred();
  const handle = createRef<PaymentElementHandle>();
  const cardInputs = { card: createRef<CardElementHandle>(), cvc: createRef<SplitFieldHandle>() };

  const loadCatalogs = async (): Promise<void> => {
    const locale = resolveCatalogLocale(currentLocaleTag());
    await Promise.all([setAddressLocale(locale), setPaymentLocale(locale)]);
  };

  const frame = createVisibleFrame({
    rootNode,
    host,
    createTheme,
    onApplied: () => {
      void loadCatalogs();
      model.relocalize();
    },
    focus: () => handle.current?.focus(),
  });

  const model = createPaymentStore({
    // SECURITY: the replies (lists, defaults, country) travel on the sibling link only.
    requestView: (signal) =>
      controller.request("payment.view", {}, { signal, timeoutMs: VIEW_TIMEOUT_MS }),
    requestProject: (payload, signal) =>
      controller.request("form.project", payload, { signal, timeoutMs: PROJECT_TIMEOUT_MS }),
    enrich: enrichProjection,
    locale: currentLocaleTag,
    report: frame.report,
    announce,
    emitChange: (change) => {
      host.emit("payment.changed", change);
    },
    cardInputs,
  });

  // SECURITY: the customer's entries, and the card or the security code, leave this frame only as these replies on the
  // sibling link to the controller, and only for the selection the frame froze at `payment.collect`.
  controller.handle("payment.collect", () => model.collect());
  controller.handle("secure_input.collect", (request) => model.collectCardParts(request));

  // A request, so the errors are shown before the loader's focus arrives.
  controller.handle("payment.errors", ({ errors }) => {
    model.showErrors(errors);
    return {};
  });

  controller.on("payment.stale", () => {
    model.refresh();
  });
  controller.on("payment.settled", () => {
    model.settled();
  });

  host.on("element.clear", () => {
    model.clear();
  });
  host.on("element.collapse", () => {
    model.collapse();
  });

  // The full effective options; before the first render this only stores them.
  host.on("element.options", (payload) => {
    model.setOptions(payload);
    optionsReceived.resolve();
  });

  host.on("element.strip", (hint) => {
    model.setStrip(hint);
  });

  controller.on("session.view", (view) => {
    // SECURITY: the entries clear after a successful payment (doc 09 §4).
    if (view.state === "completed") model.completed();
    frame.start(optionsReceived.promise, loadCatalogs, () => {
      withReactAriaPressableStyle(document);
      const root = createRoot(rootNode);
      flushSync(() => {
        root.render(
          createElement(
            I18nProvider,
            null,
            createElement(PaymentElement, { ref: handle, model, cardInputs }),
          ),
        );
      });
      model.refresh();
    });
  });
}

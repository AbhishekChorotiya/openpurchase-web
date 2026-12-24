// Form frame runtime: links to the host and the controller, then renders the address element once the session is ready.
import { createElement, createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

import { I18nProvider } from "../shared/i18n/provider.jsx";
import { currentLocaleTag } from "../shared/i18n/intl.js";
import { resolveCatalogLocale } from "../shared/i18n/resolve.js";
import { createDeferred } from "../shared/frame/deferred.js";
import { openFrameLinks } from "../shared/frame/open-frame-links.js";
import { createVisibleFrame } from "../shared/frame/visible-frame.js";
import { type FrameBootParams, parseBootParams } from "../shared/protocol/boot-params.js";
import { createControllerFormLink, createFormHostLink } from "../shared/protocol/form-links.js";
import type { addressOptionsSchema } from "../shared/protocol/messages/host/address-options.js";
import { AddressForm, type AddressFormHandle } from "../shared/form-render/address-form.jsx";
import { setAddressLocale } from "../shared/form-render/address-catalog.js";
import { enrichProjection } from "../shared/form-render/enrich.js";
import { createProjectionStore } from "../shared/form-render/projection-store.js";
import type { AddressChange } from "../shared/form-render/projection.js";
import type * as z from "zod/mini";
import { withReactAriaPressableStyle } from "../shared/workarounds/with-react-aria-pressable-style.js";

// The engine waits up to 11 s for the field configuration, so a projection may take that long.
const PROJECT_TIMEOUT_MS = 15_000;

const bootParams = parseBootParams(location.hash);
const mountNode = document.getElementById("root");

// SECURITY: the page chooses the fragment, so only a boot that names the form runtime renders the address form.
if (bootParams?.runtime === "form" && mountNode) {
  void startForm(bootParams, mountNode);
}

async function startForm(boot: FrameBootParams, rootNode: HTMLElement): Promise<void> {
  const { hostPort, controllerPort, createTheme } = await openFrameLinks(boot);
  const host = createFormHostLink(hostPort);
  const controller = createControllerFormLink(controllerPort);
  let options: z.output<typeof addressOptionsSchema> = { mode: "billing" };
  // The frame renders after the loader's options, so merchant defaults are in the first render.
  const optionsReceived = createDeferred();
  const handle = createRef<AddressFormHandle>();
  let root: Root | undefined;

  const frame = createVisibleFrame({
    rootNode,
    host,
    createTheme,
    onApplied: () => {
      void setAddressLocale(resolveCatalogLocale(currentLocaleTag()));
      store.relocalize();
    },
    focus: () => handle.current?.focus(),
  });

  const store = createProjectionStore({
    // SECURITY: the reply (defaults, country) travels on the sibling link only.
    request: (payload, signal) =>
      controller.request("form.project", payload, { signal, timeoutMs: PROJECT_TIMEOUT_MS }),
    enrich: enrichProjection,
    locale: currentLocaleTag,
    onUnavailable: () => {
      frame.report(["address: schema unavailable"]);
    },
  });

  // SECURITY: the customer's entries leave this frame only as this reply on the sibling link to the controller.
  // The form waits for a pending country change or a projection in flight itself, once, so the controller's timeout covers one wait.
  controller.handle("form.collect", ({ validate }) =>
    handle.current ? handle.current.collect({ validate }) : { notReady: true as const },
  );

  // A request, so the errors are shown before the loader's focus arrives.
  controller.handle("form.errors", ({ errors }) => {
    handle.current?.showErrors(errors);
    return {};
  });

  controller.on("form.stale", () => {
    store.refresh();
  });

  host.on("element.clear", () => {
    handle.current?.clear();
  });

  // The full effective options; before the first render this only stores them.
  host.on("element.options", (payload) => {
    options = payload;
    optionsReceived.resolve();
    render();
  });

  const handleChange = (change: AddressChange): void => {
    host.emit("address.changed", change);
  };

  function render(): void {
    if (!root) return;
    flushSync(() => {
      root?.render(
        createElement(
          I18nProvider,
          null,
          createElement(AddressForm, {
            ref: handle,
            store,
            options: {
              ...(options.disabled !== undefined && { disabled: options.disabled }),
              ...(options.defaultValues !== undefined && { defaultValues: options.defaultValues }),
            },
            onChange: handleChange,
          }),
        ),
      );
    });
  }

  controller.on("session.view", (view) => {
    // SECURITY: the entries clear after a successful payment (doc 09 §4).
    if (view.state === "completed") handle.current?.clear();
    frame.start(
      optionsReceived.promise,
      () => setAddressLocale(resolveCatalogLocale(currentLocaleTag())),
      () => {
        withReactAriaPressableStyle(document);
        root = createRoot(rootNode);
        render();
        store.refresh();
      },
    );
  });
}

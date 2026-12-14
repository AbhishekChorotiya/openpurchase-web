// Form frame runtime: links to the host and the controller, then renders the address element once the session is ready.
import { createElement, createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

import { I18nProvider } from "../shared/i18n/provider.jsx";
import { currentLocaleTag } from "../shared/i18n/intl.js";
import { readPresentation } from "../shared/i18n/presentation.js";
import { resolveCatalogLocale, setDocumentLocale } from "../shared/i18n/resolve.js";
import { observeHeight } from "../shared/frame/observe-height.js";
import {
  capWarnings,
  createDeferred,
  waitForFirstPresentation,
} from "../shared/frame/presentation-apply.js";
import { createPresentationQueue } from "../shared/frame/presentation-queue.js";
import { type FrameBootParams, parseBootParams } from "../shared/protocol/boot-params.js";
import { acceptHostLink, connectToController } from "../shared/protocol/handshake.js";
import { createControllerFormLink, createFormHostLink } from "../shared/protocol/form-links.js";
import type { addressOptionsSchema } from "../shared/protocol/messages/address-options.js";
import { AddressForm, type AddressFormHandle } from "../shared/form-render/address-form.jsx";
import { setAddressLocale } from "../shared/form-render/address-catalog.js";
import { enrichProjection } from "../shared/form-render/enrich.js";
import { createProjectionStore } from "../shared/form-render/projection-store.js";
import type { AddressChange } from "../shared/form-render/types.js";
import type * as z from "zod/mini";

// The engine waits up to 11 s for the field configuration, so a projection may take that long.
const PROJECT_TIMEOUT_MS = 15_000;

const boot = parseBootParams(location.hash);
const rootNode = document.getElementById("root");

// SECURITY: the page chooses the fragment, so only a boot that names the form runtime renders the address form.
if (boot?.runtime === "form" && rootNode) {
  void startForm(boot, rootNode);
}

async function startForm(boot: FrameBootParams, rootNode: HTMLElement): Promise<void> {
  // The right lang and dir before the first paint; `element.configure` refines the tag.
  if (boot.locale) setDocumentLocale(document, boot.locale);
  // The theme chunk downloads in parallel with the links, and is awaited only when something needs theming.
  const themeModule = import("../shared/theme/presentation.js");
  const [hostPort, controllerPort] = await Promise.all([
    acceptHostLink(boot),
    connectToController(boot, { sdkOrigin: location.origin }),
  ]);
  const host = createFormHostLink(hostPort);
  const controller = createControllerFormLink(controllerPort);
  let options: z.output<typeof addressOptionsSchema> = { mode: "billing" };
  // The frame renders after the loader's options, so merchant defaults are in the first render.
  const hasOptions = createDeferred();
  const handle = createRef<AddressFormHandle>();
  let root: Root | undefined;
  let remeasure: (() => void) | undefined;
  // A focus request that arrives before the first render is applied right after it.
  let isFocusPending = false;

  function report(issues: string[]): void {
    if (issues.length === 0) return;
    // SECURITY: warnings carry names only, never merchant values; they are capped like the wire schema.
    const warnings = capWarnings(issues);
    for (const warning of warnings) console.warn(`OpenPurchase: ${warning}`);
    host.emit("element.warnings", { warnings });
  }

  const store = createProjectionStore({
    // SECURITY: the reply (defaults, country) travels on the sibling link only.
    request: (payload, signal) =>
      controller.request("form.project", payload, { signal, timeoutMs: PROJECT_TIMEOUT_MS }),
    enrich: enrichProjection,
    locale: currentLocaleTag,
    onUnavailable: () => {
      report(["address: schema unavailable"]);
    },
  });

  const { schedule, hasFirstApplied } = createPresentationQueue({
    createTheme: async () => (await themeModule).createThemeApplier(document, __OP_FONT_ORIGINS__),
    onIssues: report,
    onApplied: () => {
      void setAddressLocale(resolveCatalogLocale(currentLocaleTag()));
      store.relocalize();
      remeasure?.();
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

  host.on("element.focus", () => {
    if (handle.current) handle.current.focus();
    else isFocusPending = true;
  });

  // Only an element inside this frame's root is blurred, never the document body.
  host.on("element.blur", () => {
    isFocusPending = false;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootNode.contains(focused)) focused.blur();
  });

  host.on("element.clear", () => {
    handle.current?.clear();
  });

  // The full effective options; before the first render this only stores them.
  host.on("element.options", (payload) => {
    options = payload;
    hasOptions.resolve();
    render();
  });

  // Both listeners are registered in the same turn as the link, so the loader's first message is never missed.
  host.on("element.configure", (payload) => {
    schedule(readPresentation(payload), true);
  });
  host.on("element.update", (payload) => {
    schedule(readPresentation(payload), false);
  });

  const onChange = (change: AddressChange): void => {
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
            onChange,
          }),
        ),
      );
    });
  }

  let isStarting = false;
  controller.on("session.view", (view) => {
    // SECURITY: the entries clear after a successful payment (doc 09 §4).
    if (view.state === "completed") handle.current?.clear();
    if (root || isStarting) return;
    isStarting = true;
    // Rendering waits for the first presentation and the options, so the element never shows unthemed, in the wrong language or without defaults.
    void Promise.all([waitForFirstPresentation(hasFirstApplied), hasOptions.promise]).then(
      async () => {
        await setAddressLocale(resolveCatalogLocale(currentLocaleTag()));
        root = createRoot(rootNode);
        render();
        store.refresh();
        if (isFocusPending) {
          isFocusPending = false;
          handle.current?.focus();
        }
        remeasure = observeHeight(rootNode, (height) => {
          host.emit("element.resize", { height });
        });
        document.fonts.addEventListener("loadingdone", remeasure);
        host.emit("element.ready", {});
      },
    );
  });
}

// Element frame runtime: links to the host and controller, then renders the card element once the session is ready.
import { type ComponentProps, createElement, createRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

import { I18nProvider } from "../shared/i18n/provider.jsx";
import { readPresentation } from "../shared/i18n/presentation.js";
import { setDocumentLocale } from "../shared/i18n/resolve.js";
import { acceptHostLink, connectToController } from "../shared/protocol/handshake.js";
import { capWarnings, waitForFirstPresentation } from "../shared/frame/presentation-apply.js";
import { createControllerSiblingLink, createElementHostLink } from "../shared/protocol/links.js";
import {
  type FrameBootParams,
  type FrameElementOptions,
  parseBootParams,
} from "../shared/protocol/boot-params.js";
import { CardElement, type CardElementHandle } from "./card/card-element.jsx";
import type { CardChange } from "./card/card-fields.js";
import { markSensitive } from "@openpurchase/core/lib";
import { SplitFieldElement, type SplitFieldHandle } from "./card/split-field-element.jsx";
import type { CvcContext } from "./card/split-field-rules.js";
import { createPresentationQueue } from "./presentation-queue.js";

// The iframe reports at most this content height to the host.
const MAX_REPORTED_HEIGHT_PX = 2000;

const boot = parseBootParams(location.hash);
const rootNode = document.getElementById("root");

if (boot?.runtime === "element" && boot.elementType && rootNode) {
  void startElement(boot, boot.elementType, rootNode);
}

async function startElement(
  boot: FrameBootParams,
  elementType: NonNullable<FrameBootParams["elementType"]>,
  rootNode: HTMLElement,
): Promise<void> {
  // The right lang and dir before the first paint; `element.configure` refines the tag.
  if (boot.locale) setDocumentLocale(document, boot.locale);
  // The theme chunk downloads in parallel with the host link, and is awaited only when something needs theming.
  const themeModule = import("../shared/theme/presentation.js");
  const [hostPort, controllerPort] = await Promise.all([
    acceptHostLink(boot),
    connectToController(boot, { sdkOrigin: location.origin }),
  ]);
  const host = createElementHostLink(hostPort);
  const controller = createControllerSiblingLink(controllerPort);
  let options: FrameElementOptions = boot.options ?? {};
  // SECURITY: the brand fixes the security code length and the saved-card mode, so no later message changes it.
  const pinnedBrand = boot.options?.brand;
  let remeasure: (() => void) | undefined;
  const { schedule, hasFirstApplied } = createPresentationQueue({
    createTheme: async () => (await themeModule).createThemeApplier(document, __OP_FONT_ORIGINS__),
    onIssues: report,
    onApplied: () => remeasure?.(),
  });

  const card = createRef<CardElementHandle>();
  const field = createRef<SplitFieldHandle>();
  const active: RefObject<CardElementHandle | SplitFieldHandle | null> =
    elementType === "card" ? card : field;
  let context: CvcContext = {};
  let root: Root | undefined;
  let lastStateKey = "";
  // A focus request that arrives before the first render is applied right after it.
  let isFocusPending = false;

  // SECURITY: card values leave this frame only as this reply on the sibling link to the controller.
  controller.handle("secure_input.collect", (request) =>
    answerCollect(request.parts, elementType, { card, field }),
  );

  host.on("element.focus", () => {
    if (active.current) active.current.focus();
    else isFocusPending = true;
  });

  // Only an element inside this frame's root is blurred, never the document body.
  host.on("element.blur", () => {
    isFocusPending = false;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootNode.contains(focused)) focused.blur();
  });

  // The change event fires only when the cleared value differs from the last one reported.
  host.on("element.clear", () => {
    active.current?.clear();
  });

  // The full effective options; before the first render this only stores them.
  host.on("element.options", (payload) => {
    options = { ...payload, ...(pinnedBrand !== undefined && { brand: pinnedBrand }) };
    render();
  });

  // Both listeners are registered in the same turn as the link, so the loader's first message is never missed.
  host.on("element.configure", (payload) => {
    schedule(readPresentation(payload), true);
  });
  host.on("element.update", (payload) => {
    schedule(readPresentation(payload), false);
  });

  function report(issues: string[]): void {
    if (issues.length === 0) return;
    // SECURITY: warnings carry names only, never merchant values; they are capped like the wire schema.
    const warnings = capWarnings(issues);
    for (const warning of warnings) console.warn(`OpenPurchase: ${warning}`);
    host.emit("element.warnings", { warnings });
  }

  // The brand only matters from a number field; the controller drops it from any other frame.
  const onChange = (change: CardChange): void => {
    host.emit("element.changed", change);
    const state = {
      field: elementType === "card" ? ("cardNumber" as const) : elementType,
      complete: change.complete,
      ...(change.brand !== undefined && { brand: change.brand }),
    };
    const key = JSON.stringify(state);
    if (key === lastStateKey) return;
    lastStateKey = key;
    controller.emit("field.state", state);
  };

  const render = (): void => {
    if (!root) return;
    const element =
      elementType === "card"
        ? createElement(CardElement, {
            ref: card,
            onChange,
            disabled: options.disabled === true,
            showBrandIcon: options.showBrandIcon !== false,
          })
        : createElement<ComponentProps<typeof SplitFieldElement>>(SplitFieldElement, {
            ref: field,
            part: elementType,
            options,
            context,
            onChange,
            onAdvance: () => {
              host.emit("element.advance", {});
            },
          });
    flushSync(() => {
      root?.render(createElement(I18nProvider, null, element));
    });
  };

  controller.on("field.context", (next) => {
    context = next;
    render();
  });

  let isStarting = false;
  controller.on("session.view", (view) => {
    // SECURITY: secure fields clear after a successful payment (doc 09 §4).
    if (view.state === "completed") active.current?.clear();
    if (root || isStarting) return;
    isStarting = true;
    // Rendering waits for the first presentation, so the element never shows unthemed or in the wrong language.
    void waitForFirstPresentation(hasFirstApplied).then(() => {
      root = createRoot(rootNode);
      render();
      if (isFocusPending) {
        isFocusPending = false;
        active.current?.focus();
      }
      remeasure = observeHeight(rootNode, (height) => {
        host.emit("element.resize", { height });
      });
      document.fonts.addEventListener("loadingdone", remeasure);
      host.emit("element.ready", {});
    });
  });
}

// Answers the controller's collect request from whichever element this frame renders.
function answerCollect(
  requestedParts: readonly string[],
  elementType: NonNullable<FrameBootParams["elementType"]>,
  handles: { card: RefObject<CardElementHandle | null>; field: RefObject<SplitFieldHandle | null> },
) {
  if (handles.card.current) return handles.card.current.collect();
  if (!handles.field.current) throw new Error("The element is not rendered yet.");
  // Only the part this frame renders may be answered; the controller never asks for more.
  if (elementType !== "card" && !requestedParts.includes(elementType)) {
    return { parts: markSensitive({}) };
  }
  return handles.field.current.collect();
}

// The iframe cannot size itself, so the host is told the content height.
function observeHeight(node: HTMLElement, onHeight: (height: number) => void): () => void {
  let last = -1;
  const report = (): void => {
    const height = Math.min(Math.ceil(node.getBoundingClientRect().height), MAX_REPORTED_HEIGHT_PX);
    if (height === last) return;
    last = height;
    onHeight(height);
  };
  new ResizeObserver(report).observe(node);
  report();
  return report;
}

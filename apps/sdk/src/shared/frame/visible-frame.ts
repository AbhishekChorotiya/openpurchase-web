// What the form and payment frames share: the presentation queue, warnings, the host's focus and blur, and the order of the first
// render (presentation and options in, then render, resize, ready).
import { readPresentation } from "../i18n/presentation.js";
import type {
  sharedElementToHostEvents,
  sharedHostToElementEvents,
} from "../protocol/messages/host/host-element.js";
import type { RpcMessages } from "../protocol/messages/rpc-specs.js";
import type { RpcChannel } from "../protocol/rpc-channel.js";
import { observeHeight } from "./observe-height.js";
import type { FrameLinks } from "./open-frame-links.js";
import { withFocusRestore } from "../workarounds/with-focus-restore.js";
import { capWarnings, waitForFirstPresentation } from "./presentation-apply.js";
import { createPresentationQueue } from "./presentation-queue.js";

interface SharedMessages<TEvents extends RpcMessages["events"]> extends RpcMessages {
  readonly events: TEvents;
}

type SharedHostLink = RpcChannel<
  SharedMessages<typeof sharedHostToElementEvents>,
  SharedMessages<typeof sharedElementToHostEvents>
>;

export interface VisibleFrameOptions {
  readonly rootNode: HTMLElement;
  readonly host: SharedHostLink;
  readonly createTheme: FrameLinks["createTheme"];
  /** What the frame redoes after each applied presentation: its catalogs and its projections. */
  readonly onApplied: () => void;
  /** Focuses the frame's first field; called when the host asked and the frame has rendered. */
  readonly focus: () => void;
}

export interface VisibleFrame {
  /** Logs and sends the names of dropped or invalid items. */
  readonly report: (issues: string[]) => void;
  /**
   * Once the first presentation and `optionsReceived` are in: `prepare` (catalogs), `mount` (render and first requests), the
   * pending focus, then the height reports and `element.ready`. A second call does nothing.
   */
  readonly start: (
    optionsReceived: Promise<void>,
    prepare: () => Promise<void>,
    mount: () => void,
  ) => void;
}

export function createVisibleFrame(options: VisibleFrameOptions): VisibleFrame {
  const { rootNode, host } = options;
  let remeasure: (() => void) | undefined;
  // A focus request that arrives before the first render is applied right after it.
  let isFocusPending = false;
  let isStarting = false;

  function report(issues: string[]): void {
    if (issues.length === 0) return;
    // SECURITY: warnings carry names only, never merchant values; they are capped like the wire schema.
    const warnings = capWarnings(issues);
    for (const warning of warnings) console.warn(`OpenPurchase: ${warning}`);
    host.emit("element.warnings", { warnings });
  }

  const { schedule, firstApplied } = createPresentationQueue({
    createTheme: options.createTheme,
    onIssues: report,
    onApplied: () => {
      options.onApplied();
      remeasure?.();
    },
  });

  const focus = (): void => {
    if (remeasure) options.focus();
    else isFocusPending = true;
  };
  host.on("element.focus", focus);
  withFocusRestore(host, focus);

  // Only an element inside this frame's root is blurred, never the document body.
  host.on("element.blur", () => {
    isFocusPending = false;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootNode.contains(focused)) focused.blur();
  });

  // Both listeners are registered in the same turn as the link, so the loader's first message is never missed.
  host.on("element.configure", (payload) => {
    schedule(readPresentation(payload), true);
  });
  host.on("element.update", (payload) => {
    schedule(readPresentation(payload), false);
  });

  return {
    report,
    start(optionsReceived, prepare, mount) {
      if (isStarting) return;
      isStarting = true;
      // Rendering waits for the first presentation and the options, so the element never shows unthemed, in the wrong language or without defaults.
      void Promise.all([waitForFirstPresentation(firstApplied), optionsReceived]).then(async () => {
        await prepare();
        mount();
        if (isFocusPending) {
          isFocusPending = false;
          options.focus();
        }
        remeasure = observeHeight(rootNode, (height) => {
          host.emit("element.resize", { height });
        });
        document.fonts.addEventListener("loadingdone", remeasure);
        host.emit("element.ready", {});
      });
    },
  };
}

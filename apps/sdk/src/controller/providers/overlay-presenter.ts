// NextActionPresenter for the web: shows 3DS challenge and frame redirect views in the loader's overlay frame.
import type {
  NextActionPresenter,
  NextActionView,
  PresenterOutcome,
} from "@openpurchase/core/ports";

import type { createHostLink } from "../../shared/host-link/links.js";
import type { OverlaySiblingLink } from "../../shared/protocol/element-links.js";
import type { OverlayRegistry } from "../registry/overlay-registry.js";

// The loader waits for the frame to load and link (up to 30 s + 10 s + 10 s) before it answers.
const OVERLAY_REQUEST_TIMEOUT_MS = 60_000;

// A function, not a property read: the signal may abort during the await, which narrowing would hide.
const hasAborted = (signal: AbortSignal): boolean => signal.aborted;

const DISMISSED: PresenterOutcome = { type: "dismissed", reason: "close" };

export interface OverlayPresenter extends NextActionPresenter {
  /** The confirm is over: the loader removes the overlay. Safe to call when none was shown. */
  release(): void;
}

// Shows the view on the overlay's link and settles with its outcome, or dismissed when the signal aborts first.
function waitForOutcome(
  link: OverlaySiblingLink,
  view: NextActionView,
  signal: AbortSignal,
): Promise<PresenterOutcome> {
  return new Promise<PresenterOutcome>((resolve) => {
    const stop = (): void => {
      off();
      signal.removeEventListener("abort", handleAbort);
    };
    const handleAbort = (): void => {
      stop();
      resolve(DISMISSED);
    };
    const off = link.on("view.outcome", (outcome) => {
      stop();
      resolve(outcome);
    });
    signal.addEventListener("abort", handleAbort);
    // SECURITY: the creq goes only on this link, after the overlay's own link is up.
    link.emit("view.show", view);
  });
}

export function createOverlayPresenter(dependencies: {
  host: Pick<ReturnType<typeof createHostLink>, "request" | "emit">;
  registry: OverlayRegistry;
}): OverlayPresenter {
  const { host, registry } = dependencies;
  let hasRequested = false;

  return {
    async present(view: NextActionView, { signal }) {
      if (signal.aborted) return DISMISSED;
      // Set before the request: a request that timed out may still have created the frame.
      hasRequested = true;
      try {
        const answer = await host.request(
          "overlay.request",
          { view: view.type },
          { signal, timeoutMs: OVERLAY_REQUEST_TIMEOUT_MS },
        );
        const overlay = registry.current();
        if (!answer.accepted || !overlay || hasAborted(signal)) return DISMISSED;
        return await waitForOutcome(overlay.link, view, signal);
      } catch {
        // A request that failed or timed out means no view; the engine reconciles instead.
        return DISMISSED;
      }
    },

    release() {
      if (!hasRequested) return;
      hasRequested = false;
      const overlay = registry.current();
      if (overlay) registry.forget(overlay.frameId);
      host.emit("overlay.release", {});
    },
  };
}

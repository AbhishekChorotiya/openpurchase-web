// The overlay's accessible container: title, Close, Escape, focus, and the view it frames.
import type { BackendMessage, NextActionView, PresenterOutcome } from "@openpurchase/core/ports";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { tv } from "tailwind-variants/lite";

import { useMessage } from "../shared/i18n/provider.jsx";
import { RedirectFrame } from "./redirect-frame.jsx";
import { ThreeDsChallengeFrame } from "./three-ds-challenge-frame.jsx";
import {
  type OverlayClock,
  REDIRECT_STALL_MS,
  useDismissOnEscape,
  useRedirectStallHint,
} from "./use-overlay-effects.js";

export { REDIRECT_STALL_MS };

const CLOSE_OUTCOME: PresenterOutcome = { type: "dismissed", reason: "close" };

// Full screen on a phone; a centred panel on a larger viewport (EMVCo 600x400 window for the challenge).
const overlayView = tv({
  slots: {
    backdrop: "flex h-dvh w-full items-stretch justify-center bg-primary/50 sm:items-center",
    panel:
      "flex h-full w-full flex-col bg-surface font-base text-base text-primary outline-none sm:h-auto sm:max-h-[90dvh] sm:max-w-[90vw] sm:rounded-container",
    header: "flex items-center justify-between gap-inline border-b border-border px-control-x py-2",
    title: "text-label font-medium",
    close:
      "h-control rounded-control px-control-x text-label text-secondary data-[focus-visible]:outline-2 data-[focus-visible]:outline-focus-ring",
    body: "min-h-0 flex-1",
    status: "flex flex-1 items-center justify-center p-6 text-center text-secondary",
    hint: "px-control-x py-2 text-caption text-secondary",
  },
  variants: {
    size: {
      challenge: { body: "sm:h-[400px] sm:w-[600px]" },
      page: { body: "sm:h-[640px] sm:w-[600px]" },
    },
  },
});

export interface OverlayViewProps {
  readonly view: NextActionView;
  readonly onOutcome: (outcome: PresenterOutcome) => void;
  /** Subscribes to the loader's `overlay.escape` (Escape pressed in the host document); returns the unsubscribe. */
  readonly subscribeEscape: (listener: () => void) => () => void;
  readonly clock?: OverlayClock;
}

const realClock: OverlayClock = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    if (typeof handle === "number") window.clearTimeout(handle);
  },
};

export function OverlayView({
  view,
  onOutcome,
  subscribeEscape,
  clock = realClock,
}: OverlayViewProps) {
  const text = useMessage();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const hasSettled = useRef(false);
  const [isSettled, setSettled] = useState(false);
  const isChallenge = view.type === "three_ds_challenge";
  const size = isChallenge ? "challenge" : "page";
  const styles = overlayView({ size });

  // One outcome per view: Close, both Escape paths and the nested frame can race.
  const settle = useCallback(
    (outcome: PresenterOutcome) => {
      if (hasSettled.current) return;
      hasSettled.current = true;
      setSettled(true);
      onOutcome(outcome);
    },
    [onOutcome],
  );

  // Focus moves into the frame so the keyboard works at once, and returns to the panel when the view is over.
  useEffect(() => {
    panel.current?.focus();
  }, [isSettled]);

  useDismissOnEscape(settle, subscribeEscape);
  const isStalled = useRedirectStallHint(clock, view.type === "redirect", isSettled);

  const dismissOnLoadRefused = useCallback(() => {
    settle(CLOSE_OUTCOME);
  }, [settle]);
  const completeWithMessage = useCallback(
    (message: BackendMessage) => {
      settle({ type: "completed", message });
    },
    [settle],
  );

  return (
    <div className={styles.backdrop()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={styles.panel()}
      >
        <div className={styles.header()}>
          <h1 id={titleId} className={styles.title()}>
            {text(isChallenge ? "overlay.title.three_ds_challenge" : "overlay.title.redirect")}
          </h1>
          {!isSettled && (
            <Button
              className={styles.close()}
              onPress={() => {
                settle(CLOSE_OUTCOME);
              }}
            >
              {text("overlay.close")}
            </Button>
          )}
        </div>
        {isSettled ? (
          <p role="status" className={styles.status()}>
            {text("overlay.busy")}
          </p>
        ) : (
          <>
            <div className={styles.body()}>
              {view.type === "three_ds_challenge" ? (
                <ThreeDsChallengeFrame
                  view={view}
                  onMessage={completeWithMessage}
                  onLoadRefused={dismissOnLoadRefused}
                />
              ) : (
                <RedirectFrame
                  view={view}
                  onMessage={completeWithMessage}
                  onLoadRefused={dismissOnLoadRefused}
                />
              )}
            </div>
            {isStalled && (
              <p role="status" className={styles.hint()}>
                {text("overlay.stalled")}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

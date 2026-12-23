// The overlay's two document-level effects: dismiss on Escape, and the hint shown while a redirect stalls.
import type { ClockPort, PresenterOutcome } from "@openpurchase/core/ports";
import { useEffect, useState } from "react";

// The engine reconciles after 60 s without a message; this only tells the customer why nothing happens.
export const REDIRECT_STALL_MS = 60_000;

export type OverlayClock = Pick<ClockPort, "setTimeout" | "clearTimeout">;

const ESCAPE_OUTCOME: PresenterOutcome = { type: "dismissed", reason: "escape" };

/** Escape pressed in the overlay (keydown) or in the host document (the loader's `overlay.escape`) settles it. */
export function useDismissOnEscape(
  settle: (outcome: PresenterOutcome) => void,
  subscribeEscape: (listener: () => void) => () => void,
): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") settle(ESCAPE_OUTCOME);
    };
    document.addEventListener("keydown", handleKeyDown);
    const off = subscribeEscape(() => {
      settle(ESCAPE_OUTCOME);
    });
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      off();
    };
  }, [settle, subscribeEscape]);
}

/** True once a redirect has waited REDIRECT_STALL_MS without the view settling. */
export function useRedirectStallHint(
  clock: OverlayClock,
  isRedirect: boolean,
  isSettled: boolean,
): boolean {
  const [isStalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isRedirect || isSettled) return;
    const timer = clock.setTimeout(() => {
      setStalled(true);
    }, REDIRECT_STALL_MS);
    return () => {
      clock.clearTimeout(timer);
    };
  }, [clock, isSettled, isRedirect]);
  return isStalled;
}

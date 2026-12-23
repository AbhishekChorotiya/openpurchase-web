// Creates the overlay lazily for `overlay.request`, only while a confirm is in flight, and removes it on release.
import type { OverlayFrame } from "./create-overlay-frame.js";

export interface OverlayManager {
  /** Creates (or reuses) the overlay and shows it; `accepted: false` when no confirm is in flight or it could not start. */
  request(): Promise<{ accepted: boolean }>;
  /** Removes the overlay and tells the controller it is gone. */
  release(): void;
  /** Removes the overlay without telling the controller (its link is closed). */
  destroy(): void;
}

export function createOverlayManager(dependencies: {
  isConfirmInFlight: () => boolean;
  createFrame: () => Promise<OverlayFrame>;
  onRemoved: (frameId: string) => void;
}): OverlayManager {
  const { isConfirmInFlight, createFrame, onRemoved } = dependencies;
  const refused = { accepted: false };
  let pending: Promise<OverlayFrame> | undefined;
  let frame: OverlayFrame | undefined;
  // Bumped by every teardown, so a request that was waiting on the frame knows it was released meanwhile.
  let generation = 0;
  const removed = new WeakSet<OverlayFrame>();

  const dispose = (target: OverlayFrame, shouldNotify: boolean): void => {
    if (removed.has(target)) return;
    removed.add(target);
    target.remove();
    if (shouldNotify) onRemoved(target.frameId);
  };
  const teardown = (shouldNotify: boolean): void => {
    generation += 1;
    const starting = pending;
    const shown = frame;
    pending = undefined;
    frame = undefined;
    if (shown) dispose(shown, shouldNotify);
    // A frame that was still starting is removed the moment it exists.
    void starting?.then(
      (created) => {
        dispose(created, shouldNotify);
      },
      () => undefined,
    );
  };

  return {
    async request() {
      if (!isConfirmInFlight()) return refused;
      const mine = generation;
      try {
        pending ??= createFrame();
        const created = await pending;
        if (mine !== generation || !isConfirmInFlight()) return refused;
        frame = created;
        created.show();
        return { accepted: true };
      } catch {
        if (mine === generation) pending = undefined;
        return refused;
      }
    },
    release: () => {
      teardown(true);
    },
    destroy: () => {
      teardown(false);
    },
  };
}

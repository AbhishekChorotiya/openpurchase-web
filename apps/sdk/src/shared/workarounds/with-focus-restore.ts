// The frame's half of the loader's focus recovery (loader/workarounds/with-focus-drop-recovery.ts): the loader only knows
// that the frame may have lost the focus, so the frame checks, and returns the focus to the input that had it.

// A drop blurs the frame just before the loader hears of it; an older blur is someone who moved on. A click into another
// frame reaches neither the loader nor this frame, so only this window tells it apart: it stays as short as a drop allows.
const RECENT_BLUR_MS = 100;

interface RestoreHost {
  on(type: "element.restore_focus", handler: () => void): unknown;
}

/**
 * Answers `element.restore_focus`: nothing while this frame still has the focus (the caret never moves) or unless it has
 * just lost it; otherwise the element that had it last gets it back, or `focus()` runs when there is none.
 *
 * @remarks Remove together with `withFocusDropRecovery`.
 */
export function withFocusRestore(host: RestoreHost, focus: () => void): void {
  let last: HTMLElement | undefined;
  let blurredAt = Number.NEGATIVE_INFINITY;
  // The whole document: a list box renders outside the frame's root.
  document.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement) last = target;
  });
  // The window's own `blur`: an element's does not bubble.
  addEventListener("blur", () => {
    blurredAt = performance.now();
  });
  host.on("element.restore_focus", () => {
    // SECURITY: `activeElement` of the merchant page can still name this frame after a click into another frame.
    if (document.hasFocus() || performance.now() - blurredAt > RECENT_BLUR_MS) return;
    if (last?.isConnected === true) last.focus({ preventScroll: true });
    else focus();
  });
}

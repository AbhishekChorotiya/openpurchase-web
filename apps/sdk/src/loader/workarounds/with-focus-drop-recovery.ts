// Chromium takes back the focus it has just given a frame when a cross-site iframe anywhere on the page (a wallet page, or
// one of the merchant's own) loads at the same moment. The host document is told: its window gets `focus` while the iframe
// is still the active element. That is the only signal used, and the frame itself decides whether it lost the focus.

// However a browser behaves, one `focus()` cannot restore for ever. Each wallet page that loads can drop it once.
const MAX_DROPS = 5;
// Chromium can refuse the frame's `focus()` until it has drawn again, so an ask is repeated on the next three frames.
const ASKS_PER_DROP = 4;

interface FrameFocus {
  focus(): void;
  blur(): void;
  remove(): void;
}

/** A `FrameFocus` whose `focus()` also watches for the drop when it is told how to restore the focus. */
export interface RecoveringFrameFocus extends FrameFocus {
  focus(restore?: () => void): void;
}

/**
 * Restores the focus Chromium drops after `focus()`. It stops watching for good as soon as the focus may have left on
 * purpose: another element is active, a key or pointer press in the host document, `blur()`, `remove()` or a hidden page.
 * A customer's own click into a frame is not watched.
 *
 * @see docs/07-merchant-api.md "Focus"
 * @remarks Remove when Chromium keeps the focus of a frame while a cross-site frame loads: the manual hunt
 *   `apps/e2e/scripts/focus-drop-hunt.js` then sees no drop (run it for a new Chromium).
 */
export function withFocusDropRecovery(iframe: Element, frame: FrameFocus): RecoveringFrameFocus {
  let watch: AbortController | undefined;
  const stop = (): void => {
    watch?.abort();
  };
  return {
    focus(restore) {
      stop();
      frame.focus();
      if (restore) watch = watchForDrop(iframe, restore);
    },
    blur() {
      stop();
      frame.blur();
    },
    remove() {
      stop();
      frame.remove();
    },
  };
}

function watchForDrop(iframe: Element, restore: () => void): AbortController {
  const watch = new AbortController();
  const { signal } = watch;
  const stop = (): void => {
    watch.abort();
  };
  let drops = MAX_DROPS;
  let asks = 0;
  let nextAsk = 0;
  const ask = (): void => {
    if (signal.aborted) return;
    // The iframe's own tree: inside a shadow root the document only names the host.
    const root = iframe.getRootNode();
    if (!("activeElement" in root) || root.activeElement !== iframe) {
      stop();
      return;
    }
    restore();
    asks -= 1;
    if (asks > 0) nextAsk = requestAnimationFrame(ask);
  };
  const check = (): void => {
    cancelAnimationFrame(nextAsk);
    if (drops === 0) stop();
    drops -= 1;
    asks = ASKS_PER_DROP;
    ask();
  };
  // The window loses the focus when a frame takes it: ours again, or another one the customer clicked.
  addEventListener(
    "blur",
    () => {
      cancelAnimationFrame(nextAsk);
    },
    { signal },
  );
  // Chromium also sends this when the focus leaves on purpose, before `activeElement` follows: look in the next task.
  addEventListener(
    "focus",
    () => {
      setTimeout(check, 0);
    },
    { signal },
  );
  // SECURITY: the customer moved on; the focus is theirs.
  for (const type of ["pointerdown", "keydown"])
    addEventListener(type, stop, { capture: true, signal });
  document.addEventListener("visibilitychange", stop, { signal });
  return watch;
}

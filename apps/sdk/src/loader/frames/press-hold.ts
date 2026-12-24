// A press on the merchant page takes the focus out of our frame at once, but its click comes only when the button is let
// go. A frame that grows in between (a field shows its error at blur) would move what is under the pointer, and the click
// would be lost. So a new size waits until the press has ended (docs/07-merchant-api.md "Focus").

export interface PressHold {
  /** Runs `change` now, or once the press in progress has ended; a later one replaces one still waiting. */
  run(change: () => void): void;
  /** Drops a waiting change and stops listening. */
  close(): void;
}

export function createPressHold(): PressHold {
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  let isPressed = false;
  let waiting: (() => void) | undefined;
  const runWaiting = (): void => {
    if (isPressed) return;
    const change = waiting;
    waiting = undefined;
    change?.();
  };
  const end = (): void => {
    if (!isPressed) return;
    isPressed = false;
    // The click is dispatched in the same task as the release: the change comes after it.
    setTimeout(runWaiting, 0);
  };
  addEventListener(
    "pointerdown",
    () => {
      isPressed = true;
    },
    options,
  );
  // A context menu takes the release with it, and a release this page never saw shows in the next move or key press.
  for (const type of ["pointerup", "pointercancel", "contextmenu"])
    addEventListener(type, end, options);
  addEventListener(
    "keydown",
    (event) => {
      // A held or modifier key (Shift for the next click, say) goes with a press that is still in progress.
      if (!event.repeat && !["Shift", "Control", "Alt", "Meta"].includes(event.key)) end();
    },
    options,
  );
  addEventListener(
    "pointermove",
    (event) => {
      if (event.buttons === 0) end();
    },
    options,
  );
  return {
    run(change) {
      waiting = change;
      runWaiting();
    },
    close() {
      waiting = undefined;
      listening.abort();
    },
  };
}

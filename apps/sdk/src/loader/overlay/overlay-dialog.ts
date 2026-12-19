// The loader-owned <dialog> around the overlay iframe: modal, scroll-locked, focus captured and restored.
import { lockScroll } from "./scroll-lock.js";

export interface OverlayDialog {
  readonly element: HTMLDialogElement;
  open(): void;
  close(): void;
  /** Closes and removes the dialog with its iframe. */
  remove(): void;
}

const FULL_SCREEN: readonly (readonly [string, string])[] = [
  ["margin", "0"],
  ["padding", "0"],
  ["border", "0"],
  ["width", "100%"],
  ["height", "100%"],
  ["max-width", "none"],
  ["max-height", "none"],
  ["background", "transparent"],
  ["overflow", "hidden"],
];

export function createOverlayDialog(
  iframe: HTMLIFrameElement,
  { label, onEscape }: { label: string; onEscape: () => void },
): OverlayDialog {
  const dialog = document.createElement("dialog");
  // SECURITY: styled through the CSSOM, never a style attribute, so a strict merchant CSP does not block it.
  for (const [property, value] of FULL_SCREEN) dialog.style.setProperty(property, value);
  dialog.setAttribute("aria-label", label);
  dialog.title = label;
  iframe.style.setProperty("width", "100%");
  iframe.style.setProperty("height", "100%");
  iframe.style.setProperty("border", "0");
  iframe.style.setProperty("display", "block");
  dialog.append(iframe);

  // A browser without modal dialogs gets a fixed layer instead (no focus trap there).
  const canModal = typeof Reflect.get(dialog, "showModal") === "function";
  if (!canModal) {
    for (const [property, value] of [
      ["position", "fixed"],
      ["inset", "0"],
      ["z-index", "2147483647"],
      ["display", "none"],
    ] as const) {
      dialog.style.setProperty(property, value);
    }
  }

  let isOpen = false;
  let unlockScroll: (() => void) | undefined;
  let previousFocus: HTMLElement | undefined;

  const restore = (): void => {
    if (!isOpen) return;
    isOpen = false;
    unlockScroll?.();
    unlockScroll = undefined;
    if (previousFocus?.isConnected) previousFocus.focus();
    previousFocus = undefined;
  };

  // Escape in the host document: the dialog closes itself and the overlay reports the dismissal.
  dialog.addEventListener("cancel", onEscape);
  // Also fires for a close the browser made itself, so scroll and focus are restored on every path.
  dialog.addEventListener("close", restore);

  const close = (): void => {
    if (!isOpen) return;
    if (canModal) dialog.close();
    else dialog.style.setProperty("display", "none");
    restore();
  };

  return {
    element: dialog,
    open() {
      if (isOpen) return;
      isOpen = true;
      previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      unlockScroll = lockScroll(document.documentElement);
      if (canModal) dialog.showModal();
      else dialog.style.setProperty("display", "block");
      iframe.focus();
    },
    close,
    remove() {
      close();
      dialog.remove();
    },
  };
}

// Creates the overlay iframe inside a modal dialog and links to it; the dialog stays closed until `show`.
import { connectFrame, HandshakeError } from "../../shared/protocol/handshake.js";
import { createHostOverlayLink } from "../../shared/protocol/element-links.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";
import { createOverlayDialog } from "../overlay/overlay-dialog.js";
import type { PresentationStore } from "../presentation/presentation-store.js";
import { frameTitle } from "./frame-titles.js";

// Time the overlay has to link to the controller after its own handshake with the loader.
const READY_TIMEOUT_MS = 10_000;

export interface OverlayFrame {
  readonly frameId: string;
  show(): void;
  remove(): void;
}

export async function createOverlayFrame(options: {
  controllerId: string;
  /** Tells the controller which frame may link, before the frame exists. */
  announce: (frameId: string) => Promise<void>;
  presentation: PresentationStore;
}): Promise<OverlayFrame> {
  const { controllerId, announce, presentation } = options;
  const locale = presentation.bootLocale();
  const label = frameTitle(locale, "overlay");
  const frameId = `ov_${randomHex(16)}`;
  const boot: FrameBootParams = {
    protocol: PROTOCOL_VERSION,
    runtime: "overlay",
    frameId,
    controllerId,
    hostOrigin: location.origin,
    bootNonce: randomHex(16),
    locale,
  };
  // SECURITY: the controller links only to a frame announced here, and only once.
  await announce(frameId);

  const iframe = document.createElement("iframe");
  iframe.name = `op-ov-${frameId}`;
  iframe.title = label;
  // SECURITY: no top navigation and no popups; `allow-forms` is inherited by the nested 3DS challenge frame.
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  iframe.setAttribute("allow", "");
  iframe.referrerPolicy = "origin";
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  let link: ReturnType<typeof createHostOverlayLink> | undefined;
  let stopUpdates: (() => void) | undefined;
  const dialog = createOverlayDialog(iframe, {
    label,
    onEscape: () => {
      link?.emit("overlay.escape", {});
    },
  });
  const connection = connectFrame(iframe, {
    frameOrigin: __OP_SDK_ORIGIN__,
    boot,
    signal: undefined,
  });
  // May run from a `<head>` script before `<body>` exists, though the DOM types say it's never null.
  ((document.body as HTMLElement | null) ?? document.documentElement).append(dialog.element);
  try {
    const port = await connection;
    const opened = createHostOverlayLink(port);
    link = opened;
    // The overlay renders after its first `overlay.configure`, so it must precede the wait for `overlay.ready`.
    opened.emit("overlay.configure", presentation.snapshot());
    stopUpdates = presentation.subscribe(() => {
      opened.emit("overlay.configure", presentation.snapshot());
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new HandshakeError("sibling_link_timeout"));
      }, READY_TIMEOUT_MS);
      opened.on("overlay.ready", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return {
      frameId,
      show() {
        dialog.open();
        opened.emit("overlay.shown", {});
      },
      remove() {
        stopUpdates?.();
        opened.close();
        dialog.remove();
      },
    };
  } catch (error) {
    stopUpdates?.();
    link?.close();
    dialog.remove();
    throw error;
  }
}

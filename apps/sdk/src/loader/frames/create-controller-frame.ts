// Creates the hidden controller iframe for one session and links to it; removes it on failure, and says when it is lost.
import { documentHost } from "./document-host.js";
import { connectFrame, HandshakeError, watchFrameReload } from "../../shared/protocol/handshake.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";
import { watchRemoval } from "./watch-removal.js";

const LOST_WARNING =
  "OpenPurchase: the SDK's hidden frame was removed or reloaded (was <body> replaced?). A session using it has ended.";

/**
 * `lost` resolves if the linked document is gone: the page took the iframe out of the document (with `<body>`, say), even to
 * put it back, or the frame loaded again. Its port is dead then, and the frame is already removed. A frame lost before it is
 * linked rejects instead.
 */
export async function createControllerFrame(signal: AbortSignal | undefined): Promise<{
  port: MessagePort;
  controllerId: string;
  remove: () => void;
  lost: Promise<void>;
}> {
  const controllerId = `ctl_${randomHex(16)}`;
  const boot: FrameBootParams = {
    protocol: PROTOCOL_VERSION,
    runtime: "controller",
    frameId: controllerId,
    controllerId,
    hostOrigin: location.origin,
    bootNonce: randomHex(16),
  };

  const iframe = document.createElement("iframe");
  iframe.name = `op-ctl-${controllerId}`;
  iframe.title = "OpenPurchase";
  // SECURITY: no top navigation and no popups for the controller; it never renders UI.
  // `allow-forms` is inherited by the nested device-data-collection frame, whose page submits a form.
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  iframe.referrerPolicy = "strict-origin";
  iframe.tabIndex = -1;
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  const connection = connectFrame(iframe, { frameOrigin: __OP_SDK_ORIGIN__, boot, signal });
  documentHost().append(iframe);
  // The linked document's window; a frame that was taken out and put back has another one.
  let view: Window | null | undefined;
  let lose = (): void => undefined;
  const lost = new Promise<void>((resolve) => {
    lose = () => {
      console.warn(LOST_WARNING);
      resolve();
    };
  });
  // Until it is linked, a frame that was put back still says its first hello.
  const stopWatching = watchRemoval(
    iframe,
    () => !iframe.isConnected || (view !== undefined && iframe.contentWindow !== view),
    lose,
  );
  let stopReload: (() => void) | undefined;
  const remove = (): void => {
    stopWatching();
    stopReload?.();
    iframe.remove();
  };
  try {
    // A lost frame says no hello, so this does not wait for the handshake's timeout.
    const port = await Promise.race([
      connection,
      lost.then(() => {
        throw new HandshakeError("frame_handshake_timeout");
      }),
    ]);
    view = iframe.contentWindow;
    stopReload = watchFrameReload(iframe, { frameOrigin: __OP_SDK_ORIGIN__, boot }, lose);
    void lost.then(remove);
    return { port, controllerId, remove, lost };
  } catch (error) {
    remove();
    throw error;
  }
}

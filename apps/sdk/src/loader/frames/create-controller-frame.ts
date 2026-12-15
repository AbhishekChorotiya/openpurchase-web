// Creates the hidden controller iframe for one session and links to it; removes it on failure.
import { connectFrame } from "../../shared/protocol/handshake.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";

export async function createControllerFrame(signal: AbortSignal | undefined): Promise<{
  port: MessagePort;
  controllerId: string;
  sendWalletLink: (frameId: string, port: MessagePort) => void;
  remove: () => void;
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
  iframe.referrerPolicy = "origin";
  iframe.tabIndex = -1;
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  const connection = connectFrame(iframe, { sdkOrigin: __OP_SDK_ORIGIN__, boot, signal });
  // May run from a `<head>` script before `<body>` exists, though the DOM types say it's never null.
  ((document.body as HTMLElement | null) ?? document.documentElement).append(iframe);
  try {
    const port = await connection;
    return {
      port,
      controllerId,
      // SECURITY: delivered only to a document on the SDK origin; the controller accepts it only for a wallet host this page announced.
      sendWalletLink: (frameId, walletPort) => {
        iframe.contentWindow?.postMessage(
          { protocol: PROTOCOL_VERSION, type: "wallet.link", frameId },
          __OP_SDK_ORIGIN__,
          [walletPort],
        );
      },
      remove: () => {
        iframe.remove();
      },
    };
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

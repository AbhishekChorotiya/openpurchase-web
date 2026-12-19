// Creates the hidden controller iframe for one session and links to it; removes it on failure.
import { documentHost } from "./document-host.js";
import { connectFrame } from "../../shared/protocol/handshake.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";

export async function createControllerFrame(signal: AbortSignal | undefined): Promise<{
  port: MessagePort;
  controllerId: string;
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
  iframe.referrerPolicy = "strict-origin";
  iframe.tabIndex = -1;
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  const connection = connectFrame(iframe, { frameOrigin: __OP_SDK_ORIGIN__, boot, signal });
  documentHost().append(iframe);
  try {
    const port = await connection;
    return {
      port,
      controllerId,
      remove: () => {
        iframe.remove();
      },
    };
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

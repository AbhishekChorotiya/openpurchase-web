// The express frame: our page on the SDK origin that nests the wallet vendor page and wires it up. It holds no card data and no vendor
// code. Link H (options, height) is relayed between the loader and the wallet page. Link C is created here and handed to the wallet
// page whole, so a Google token and contacts travel wallet page -> controller and no code in this frame or the merchant page sees them.
import type * as z from "zod/mini";

import {
  acceptHostLink,
  connectFrame,
  connectToController,
  postWalletLink,
  watchFrameReload,
} from "../shared/protocol/handshake.js";
import {
  type FrameBootParams,
  parseBootParams,
  toFrameUrl,
} from "../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../shared/protocol/envelope.js";
import type { walletPageOptionsSchema } from "../shared/protocol/messages/express-options.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../shared/protocol/host-wallet-links.js";
import { randomHex } from "../shared/random-hex.js";
import { WALLET_SANDBOX } from "../shared/wallet-sandbox.js";

// How each vendor page is framed; the loader frames this page with the same sandbox flags.
const WALLET_FRAMES = {
  "google-pay": { sandbox: WALLET_SANDBOX, allow: "payment" },
} as const;
// Step 2 runs Google Pay only.
const VENDOR = "google-pay";

type Options = z.output<typeof walletPageOptionsSchema>;

const boot = parseBootParams(location.hash);
if (boot?.runtime === "express") void startExpress(boot);

export async function startExpress(boot: FrameBootParams): Promise<void> {
  const profile = WALLET_FRAMES[VENDOR];
  const walletBoot: FrameBootParams = {
    protocol: PROTOCOL_VERSION,
    runtime: VENDOR,
    frameId: boot.frameId,
    controllerId: boot.controllerId,
    // SECURITY: the wallet page's only parent is this frame; it pins this origin and never learns the merchant's.
    hostOrigin: location.origin,
    bootNonce: randomHex(16),
    ...(boot.locale !== undefined && { locale: boot.locale }),
    ...(boot.title !== undefined && { title: boot.title }),
  };
  const iframe = document.createElement("iframe");
  iframe.title = boot.title ?? "";
  iframe.setAttribute("sandbox", profile.sandbox);
  iframe.setAttribute("allow", profile.allow);
  iframe.referrerPolicy = "no-referrer";
  iframe.style.display = "block";
  iframe.style.width = "100%";
  iframe.style.height = "100vh";
  iframe.style.border = "0";
  iframe.src = toFrameUrl(__OP_WALLET_ORIGIN__, __OP_VERSION__, walletBoot);
  document.body.style.margin = "0";

  // The wallet page loads while the loader's link is made.
  const wallet = connectFrame(iframe, {
    frameOrigin: __OP_WALLET_ORIGIN__,
    boot: walletBoot,
    signal: undefined,
  });
  // Read by the `await` below; ignored when the loader's link fails first.
  wallet.catch(() => undefined);
  document.body.append(iframe);
  let hostPort: MessagePort;
  try {
    hostPort = await acceptHostLink(boot);
  } catch {
    iframe.remove();
    return;
  }
  const host = createWalletPageHostLink(hostPort);
  // The loader sends its options right after the link, before the wallet page is linked: the newest are kept and sent then.
  let options: Options | undefined;
  let relay: ReturnType<typeof createHostWalletLink> | undefined;
  host.on("element.options", (next) => {
    options = next;
    relay?.emit("element.options", next);
  });
  host.on("element.focus", () => {
    iframe.focus({ preventScroll: true });
  });
  host.on("element.blur", () => {
    iframe.blur();
  });

  let stopWatching: (() => void) | undefined;
  const fail = (): void => {
    stopWatching?.();
    relay?.close();
    iframe.remove();
    host.emit("element.failed", {});
  };
  try {
    relay = createHostWalletLink(await wallet);
    relay.on("element.resize", (size) => {
      host.emit("element.resize", size);
    });
    if (options !== undefined) relay.emit("element.options", options);
    // The wallet document reloading or navigating would leave link C dead with nobody to answer: the element ends.
    stopWatching = watchFrameReload(
      iframe,
      { frameOrigin: __OP_WALLET_ORIGIN__, boot: walletBoot },
      fail,
    );
    // The controller link is made after the wallet page is up, so the controller has no link without a page behind it.
    const controller = await connectToController(boot, { sdkOrigin: location.origin });
    if (iframe.contentWindow === null) throw new Error("wallet frame is gone");
    postWalletLink(iframe.contentWindow, __OP_WALLET_ORIGIN__, boot.frameId, controller);
  } catch {
    fail();
  }
}

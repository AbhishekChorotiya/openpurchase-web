// The express frame: our page on the SDK origin that nests the wallet vendor page and wires it up. It holds no card data and no vendor
// code. Link H (options, height) is relayed between the loader and each wallet page. Link C is created here, one for each page, and
// handed to that page whole, so a wallet's token and contacts travel wallet page -> controller and no code in this frame or the
// merchant page sees them.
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
import { inOrder, WALLET_PAGES } from "../shared/wallets/wallet-pages.js";
import { WALLET_SANDBOX } from "../shared/wallets/wallet-sandbox.js";

// How each wallet page is framed; the loader frames this page with the same sandbox flags.
const WALLET_FRAME = { sandbox: WALLET_SANDBOX, allow: "payment" } as const;
// Between two visible wallet buttons.
const GAP_PX = 8;

type Options = z.output<typeof walletPageOptionsSchema>;

interface Page {
  readonly wallet: string;
  readonly iframe: HTMLIFrameElement;
  readonly boot: FrameBootParams;
  readonly linked: Promise<MessagePort>;
  /** The height the page reported; 0 until it has a button. */
  height: number;
  relay?: ReturnType<typeof createHostWalletLink>;
  stopWatching?: () => void;
}

const bootParams = parseBootParams(location.hash);
if (bootParams?.runtime === "express") void startExpress(bootParams);

export async function startExpress(boot: FrameBootParams): Promise<void> {
  document.body.style.margin = "0";
  // The buttons are laid out with `order`, not by moving the iframes: a moved iframe reloads and would lose its links.
  document.body.style.display = "flex";
  document.body.style.flexDirection = "column";
  // The wallet pages load while the loader's link is made.
  const pages: Page[] = WALLET_PAGES.map(({ wallet, runtime }) => {
    const walletBoot: FrameBootParams = {
      protocol: PROTOCOL_VERSION,
      runtime,
      frameId: boot.frameId,
      controllerId: boot.controllerId,
      // SECURITY: a wallet page's only parent is this frame; it pins this origin and never learns the merchant's.
      hostOrigin: location.origin,
      bootNonce: randomHex(16),
      ...(boot.locale !== undefined && { locale: boot.locale }),
      ...(boot.title !== undefined && { title: boot.title }),
    };
    const iframe = document.createElement("iframe");
    iframe.title = boot.title ?? "";
    iframe.setAttribute("sandbox", WALLET_FRAME.sandbox);
    iframe.setAttribute("allow", WALLET_FRAME.allow);
    // SECURITY: strict-origin, not no-referrer: Firefox reports ancestorOrigins "null" under no-referrer, so the host-origin check would refuse.
    iframe.referrerPolicy = "strict-origin";
    iframe.style.display = "block";
    iframe.style.width = "100%";
    // Collapsed until the page reports its height: a page that never shows a button must not push a later one out of the frame.
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.src = toFrameUrl(__OP_WALLET_ORIGIN__, __OP_VERSION__, walletBoot);
    const linked = connectFrame(iframe, {
      frameOrigin: __OP_WALLET_ORIGIN__,
      boot: walletBoot,
      signal: undefined,
    });
    // Read by `connectPage`; ignored when the loader's link fails first.
    linked.catch(() => undefined);
    return { wallet, iframe, boot: walletBoot, linked, height: 0 };
  });
  document.body.append(...pages.map(({ iframe }) => iframe));
  let hostPort: MessagePort;
  try {
    hostPort = await acceptHostLink(boot);
  } catch {
    for (const { iframe } of pages) iframe.remove();
    return;
  }
  const host = createWalletPageHostLink(hostPort);
  // The loader sends its options right after the link, before a wallet page is linked: the newest are kept and sent then.
  let options: Options | undefined;
  const live = new Set(pages);
  host.on("element.options", (next) => {
    options = next;
    layout();
    for (const { relay } of live) relay?.emit("element.options", next);
  });
  host.on("element.focus", () => {
    [...live][0]?.iframe.focus({ preventScroll: true });
  });
  host.on("element.blur", () => {
    for (const { iframe } of live) iframe.blur();
  });

  // The pages follow the merchant's `order`, the others in table order; a gap sits between two visible buttons only.
  function layout(): void {
    const sorted = inOrder(pages, ({ wallet }) => wallet, options?.order);
    sorted.forEach(({ iframe }, index) => {
      iframe.style.order = String(index);
    });
    let isFirst = true;
    for (const { iframe, height } of sorted) {
      iframe.style.marginTop = height > 0 && !isFirst ? `${GAP_PX}px` : "0";
      if (height > 0) isFirst = false;
    }
  }
  // The loader sizes this frame to its visible pages.
  const reportHeight = (): void => {
    layout();
    const visible = [...live].filter(({ height }) => height > 0);
    const gaps = Math.max(visible.length - 1, 0) * GAP_PX;
    host.emit("element.resize", {
      height: visible.reduce((sum, { height }) => sum + height, gaps),
    });
  };
  // A page that cannot run goes alone; the element ends when none is left.
  const drop = (page: Page): void => {
    if (!live.delete(page)) return;
    page.stopWatching?.();
    page.relay?.close();
    page.iframe.remove();
    if (live.size === 0) host.emit("element.failed", {});
    else reportHeight();
  };
  layout();
  async function connectPage(page: Page): Promise<void> {
    try {
      const relay = createHostWalletLink(await page.linked);
      page.relay = relay;
      relay.on("element.resize", ({ height }) => {
        page.height = height;
        page.iframe.style.height = `${height}px`;
        reportHeight();
      });
      if (options !== undefined) relay.emit("element.options", options);
      // The wallet document reloading or navigating would leave its link C dead with nobody to answer: the page ends.
      page.stopWatching = watchFrameReload(
        page.iframe,
        { frameOrigin: __OP_WALLET_ORIGIN__, boot: page.boot },
        () => {
          drop(page);
        },
      );
      // The controller link is made after the wallet page is up, so the controller has no link without a page behind it.
      const controller = await connectToController(boot, {
        sdkOrigin: location.origin,
        wallet: page.wallet,
      });
      if (page.iframe.contentWindow === null) throw new Error("wallet frame is gone");
      postWalletLink(page.iframe.contentWindow, __OP_WALLET_ORIGIN__, boot.frameId, controller);
    } catch {
      drop(page);
    }
  }
  await Promise.all(pages.map(connectPage));
}

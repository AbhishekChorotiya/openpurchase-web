// The wallet page runtime shared by every vendor page on the wallet origin: it takes link H (options, height) from its parent, the
// express frame, and link C (controller) as a port that frame hands it, then gives both to the vendor's mount. It refuses to run
// anywhere else. It imports no loader or controller code.
import { acceptHostLink, acceptWalletLinks } from "../../shared/protocol/handshake.js";
import type { FrameBootParams } from "../../shared/protocol/boot-params.js";
import { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";

interface VendorMount<Controller> {
  /** The page's document, the root of the vendor's button and the window of its script. */
  pageWindow: Window;
  wrapper: HTMLElement;
  controller: Controller;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}

/** Runs a vendor page; false when the page is not the express frame's child on the SDK origin and nothing runs. */
export async function startWalletPage<Controller>(
  boot: FrameBootParams,
  // The vendor's own end of link C, so the page holds only its own wallet's messages.
  createController: (port: MessagePort) => Controller,
  mount: (input: VendorMount<Controller>) => unknown,
): Promise<boolean> {
  // SECURITY: the parent must be the SDK origin this build serves, not whatever the fragment says: a page that frames this one directly
  // (a merchant, with its own fragment) fails here, and `acceptHostLink` pins the real parent to `hostOrigin`
  // (the embedder check on `ancestorOrigins`, which the express frame's strict-origin policy keeps real in Firefox, and the hello's exact `targetOrigin`).
  if (boot.hostOrigin !== __OP_SDK_ORIGIN__) return false;
  // Registered before the host link says hello, so link C can never arrive before its listener.
  let isLinked = false;
  const controllerPort = new Promise<MessagePort>((resolve) => {
    acceptWalletLinks(boot, {
      // One link per page: a replayed or second message is refused and its port closed.
      isExpected: (frameId) => frameId === boot.frameId && !isLinked,
      onLink: ({ port }) => {
        isLinked = true;
        resolve(port);
      },
    });
  });
  try {
    const [hostPort, walletPort] = await Promise.all([acceptHostLink(boot), controllerPort]);
    const { document } = window;
    document.body.style.margin = "0";
    const wrapper = document.createElement("div");
    wrapper.role = "group";
    if (boot.title !== undefined) wrapper.ariaLabel = boot.title;
    wrapper.lang = boot.locale ?? "en";
    document.body.append(wrapper);
    mount({
      pageWindow: window,
      wrapper,
      controller: createController(walletPort),
      host: createWalletPageHostLink(hostPort),
      locale: boot.locale ?? "en",
    });
    return true;
  } catch {
    return false;
  }
}

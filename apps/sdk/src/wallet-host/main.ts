// The wallet host: renders the express checkout element's wallet buttons into the closed shadow root the loader gave it and
// talks only over the two links it was handed. Loaded by the loader with `import()`; it imports no loader or controller code,
// and reaches the page only through `container`, so the same code can later run in a frame of its own origin.
import type { WalletHostModule } from "../shared/protocol/wallet-host-module.js";
import {
  createControllerWalletLink,
  createWalletHostLink,
} from "../shared/protocol/wallet-links.js";
import { mountGooglePay } from "./google/google-pay.js";

export const mountWalletHost: WalletHostModule["mountWalletHost"] = ({
  container,
  controller,
  host,
  boot,
}) => {
  const { ownerDocument } = container;
  const wrapper = ownerDocument.createElement("div");
  wrapper.role = "group";
  wrapper.ariaLabel = boot.title;
  wrapper.lang = boot.locale;
  container.append(wrapper);
  const controllerLink = createControllerWalletLink(controller);
  const hostLink = createWalletHostLink(host);
  const { defaultView: win } = ownerDocument;
  // A document without a window cannot run a vendor script: nothing is shown and no wallet can pay.
  if (win === null) {
    hostLink.emit("element.resize", { height: 0 });
    controllerLink.emit("wallet.ready", { wallets: [] });
  }
  const google =
    win === null
      ? undefined
      : mountGooglePay({
          win,
          root: container,
          wrapper,
          controller: controllerLink,
          host: hostLink,
          nonce: boot.nonce,
          locale: boot.locale,
        });
  return {
    destroy() {
      google?.destroy();
      controllerLink.close();
      hostLink.close();
      wrapper.remove();
    },
  };
};

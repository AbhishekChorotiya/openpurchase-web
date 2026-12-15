// The controller's links to the wallet hosts of express checkout elements, one per announced host.
import { acceptWalletLinks } from "../shared/protocol/handshake.js";
import type { FrameBootParams } from "../shared/protocol/boot-params.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import type { FrameRegistry } from "./registry/frame-registry.js";

export function startWalletLinks(
  boot: FrameBootParams,
  {
    registry,
    host,
    reportRejection,
  }: {
    registry: FrameRegistry;
    host: ReturnType<typeof createHostLink>;
    reportRejection: (rejection: RejectedMessage) => void;
  },
): void {
  acceptWalletLinks(boot, {
    isExpected: (frameId) => registry.canLinkWallet(frameId),
    onLink: ({ frameId, port }) => {
      const link = createWalletSiblingLink(port, reportRejection);
      registry.linkWallet(frameId, link);
      // The merchant sees the wallets as the element's `ready`; the loader routes this event by frame id.
      link.on("wallet.ready", ({ wallets }) => {
        host.emit("wallet.ready", { frameId, wallets });
      });
    },
  });
}

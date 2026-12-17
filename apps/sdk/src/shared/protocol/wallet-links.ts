// Link C, between the controller and a wallet page (the express checkout element). The controller's end is here; each wallet page's end
// is made by its own schema file (`messages/google-wallet.ts`, `messages/apple-wallet.ts`), so a wallet page's bundle holds only its
// own wallet's messages. Kept apart from links.ts so the wallet page bundle holds these schemas only, and from host-wallet-links.ts so the express frame, which relays link H, never holds them.
import { controllerToWallet, walletToController } from "./messages/controller-wallet.js";
import { WALLET_MAX_BYTES } from "./messages/wallet-common.js";
import { createRpcChannel, type RejectedMessage, type RpcChannel } from "./rpc-channel.js";

type OnReject = (rejection: RejectedMessage) => void;

// The controller's end of link C. Unlike the host links it may carry Sensitive, although its other end sits in the merchant page realm (ADR-048).
export type WalletSiblingLink = RpcChannel<
  typeof walletToController,
  typeof controllerToWallet,
  true
>;

export function createWalletSiblingLink(port: MessagePort, onReject?: OnReject): WalletSiblingLink {
  return createRpcChannel(port, {
    name: "controller-wallet",
    incoming: walletToController,
    outgoing: controllerToWallet,
    maxBytesByType: WALLET_MAX_BYTES,
    onReject,
  });
}

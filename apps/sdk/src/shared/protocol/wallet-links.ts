// Link C, between the controller and a wallet page (the express checkout element). Kept apart from links.ts so the wallet page bundle holds these schemas only, and from host-wallet-links.ts so the express frame, which relays link H, never holds them.
import { controllerToWallet, walletToController } from "./messages/controller-wallet.js";
import { createRpcChannel, type RejectedMessage, type RpcChannel } from "./rpc-channel.js";

type OnReject = (rejection: RejectedMessage) => void;

// A Google token is a few kB; the reply carries the request type, so the cap bounds the completion too.
const WALLET_MAX_BYTES = { "wallet.authorize": 24 * 1024 };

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

// The wallet page's end of link C.
export function createControllerWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof controllerToWallet, typeof walletToController, true>(port, {
    name: "controller-wallet",
    incoming: controllerToWallet,
    outgoing: walletToController,
    maxBytesByType: WALLET_MAX_BYTES,
    onReject,
  });
}

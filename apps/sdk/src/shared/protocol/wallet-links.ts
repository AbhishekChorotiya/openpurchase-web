// The links of the wallet host (the express checkout element). Kept apart from links.ts so the wallet host bundle holds these schemas only.
import { controllerToWallet, walletToController } from "./messages/controller-wallet.js";
import { hostToWallet, walletToHost } from "./messages/host-wallet.js";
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

// The wallet host's end of link C.
export function createControllerWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof controllerToWallet, typeof walletToController, true>(port, {
    name: "controller-wallet",
    incoming: controllerToWallet,
    outgoing: walletToController,
    maxBytesByType: WALLET_MAX_BYTES,
    onReject,
  });
}

// The loader's end of link H; `createWalletHostLink` is the wallet host's end. Host links are NoSensitive.
export function createHostWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof walletToHost, typeof hostToWallet>(port, {
    name: "host-wallet",
    incoming: walletToHost,
    outgoing: hostToWallet,
    onReject,
  });
}

export function createWalletHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToWallet, typeof walletToHost>(port, {
    name: "host-wallet",
    incoming: hostToWallet,
    outgoing: walletToHost,
    onReject,
  });
}

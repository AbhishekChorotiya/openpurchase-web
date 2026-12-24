// Link H, between the loader and a wallet page, with the express frame in the middle relaying it. Apart from controller-wallet-links.ts so the
// express frame holds only these public schemas (options, height), never the sheet or authorization ones of link C.
import { hostToWallet, walletToHost } from "./messages/host/host-wallet.js";
import { createRpcChannel, type RejectedMessage } from "./rpc-channel.js";

type OnReject = (rejection: RejectedMessage) => void;

// The loader's end of link H; `createWalletPageHostLink` is the wallet page's end. Host links are NoSensitive.
export function createHostWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof walletToHost, typeof hostToWallet>(port, {
    name: "host-wallet",
    incoming: walletToHost,
    outgoing: hostToWallet,
    onReject,
  });
}

export function createWalletPageHostLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof hostToWallet, typeof walletToHost>(port, {
    name: "host-wallet",
    incoming: hostToWallet,
    outgoing: walletToHost,
    onReject,
  });
}

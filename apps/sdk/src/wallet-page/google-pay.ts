// Entry of the Google Pay wallet page (`google-pay.html`, served from the wallet origin).
import { parseBootParams } from "../shared/protocol/boot-params.js";
import { createGoogleWalletLink } from "../shared/protocol/messages/wallet/google-wallet.js";
import { mountGooglePay } from "./google-pay/mount-google-pay.js";
import { startWalletPage } from "./runtime/start-wallet-page.js";

const boot = parseBootParams(location.hash);
if (boot?.runtime === "google-pay") {
  void startWalletPage(boot, createGoogleWalletLink, (input) => mountGooglePay(input));
}

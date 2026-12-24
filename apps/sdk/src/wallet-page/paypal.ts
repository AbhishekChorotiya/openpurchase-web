// Entry of the PayPal wallet page (`paypal.html`, served from the wallet origin).
import { parseBootParams } from "../shared/protocol/boot-params.js";
import { createPaypalWalletLink } from "../shared/protocol/messages/wallet/paypal-wallet.js";
import { mountPaypal } from "./paypal/mount-paypal.js";
import { startWalletPage } from "./runtime/start-wallet-page.js";

const boot = parseBootParams(location.hash);
if (boot?.runtime === "paypal") {
  void startWalletPage(boot, createPaypalWalletLink, (input) => mountPaypal(input));
}

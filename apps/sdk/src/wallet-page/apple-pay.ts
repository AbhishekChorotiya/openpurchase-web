// Entry of the Apple Pay wallet page (`apple-pay.html`, served from the wallet origin).
import { parseBootParams } from "../shared/protocol/boot-params.js";
import { createAppleWalletLink } from "../shared/protocol/messages/wallet/apple-wallet.js";
import { mountApplePay } from "./apple-pay/mount-apple-pay.js";
import "./apple-pay/apple-pay-button.css";
import { startWalletPage } from "./runtime/start-wallet-page.js";

const boot = parseBootParams(location.hash);
if (boot?.runtime === "apple-pay") {
  void startWalletPage(boot, createAppleWalletLink, (input) => mountApplePay(input));
}

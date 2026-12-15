// Entry point and composition root: installs window.OpenPurchase() once, even if this script loads twice.
// The only file that imports the wallet code, so the wallet area can later load lazily without touching the rest of the loader.
import type { OpFactory } from "@openpurchase/core/public";

import { createOpFactory } from "../api/open-purchase.js";
import { installWallets } from "../wallets/install-wallets.js";

declare global {
  interface Window {
    OpenPurchase?: OpFactory;
  }
}

// Read synchronously: `currentScript` is null once this script has run. The wallet host gives the nonce to Google's script and styles.
const nonce = document.currentScript?.nonce;

window.OpenPurchase ??= createOpFactory(installWallets(nonce === "" ? undefined : nonce));

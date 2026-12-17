// Entry point and composition root: installs window.OpenPurchase() once, even if this script loads twice.
// The only file that imports the wallet code, so the wallet area can later load lazily without touching the rest of the loader.
import type { OpFactory } from "@openpurchase/core/public";

import { createOpFactory } from "../api/create-op-factory.js";
import { installWallets } from "../wallets/install-wallets.js";

declare global {
  interface Window {
    OpenPurchase?: OpFactory;
  }
}

window.OpenPurchase ??= createOpFactory(installWallets());

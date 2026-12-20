// A wallets extension for tests that never create an express checkout element.
import type { WalletsExtension } from "./wallets-extension.js";

export const noWallets: WalletsExtension = {
  createExpress() {
    throw new Error("this test does not install wallets");
  },
  createPayment() {
    throw new Error("this test does not install wallets");
  },
};

// What the loader needs from the wallet code, which lives apart in `loader/wallets` and is installed by the composition root only (`entry/main.ts`).
import type { ExpressCheckoutElement } from "@openpurchase/core/public";

import type { ControllerLink } from "./controller-link.js";
import type { PresentationStore } from "../presentation/presentation-store.js";

export interface ExpressDeps {
  readonly controller: ControllerLink;
  readonly presentation: PresentationStore;
  /** Hands the controller its end of link C for an announced wallet host. */
  sendWalletLink(frameId: string, port: MessagePort): void;
  /** Called once the element is destroyed, so the session can create another. */
  onDestroyed(): void;
}

export interface WalletsExtension {
  /** @throws IntegrationError `invalid_option` when `options` do not fit the element. */
  createExpress(deps: ExpressDeps, options: unknown): ExpressCheckoutElement;
}

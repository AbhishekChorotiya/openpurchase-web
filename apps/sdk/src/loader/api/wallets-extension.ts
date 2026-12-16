// What the loader needs from the wallet code, which lives apart in `loader/wallets` and is installed by the composition root only (`entry/main.ts`).
import type { ConfirmResult, ExpressCheckoutElement } from "@openpurchase/core/public";

import type { CreateElementFrame } from "../frames/create-element-frame.js";
import type { ControllerLink } from "./controller-link.js";
import type { PresentationStore } from "../presentation/presentation-store.js";

export interface ExpressDeps {
  readonly controller: ControllerLink;
  readonly presentation: PresentationStore;
  readonly controllerId: string;
  /** Creates the express frame, the same way every other element frame is made. */
  readonly createFrame: CreateElementFrame;
  /** Finishes the held approval `holdId`; always a value. */
  resume(holdId: string): Promise<ConfirmResult>;
  /** Called once the element is destroyed, so the session can create another. */
  onDestroyed(): void;
}

export interface WalletsExtension {
  /** @throws IntegrationError `invalid_option` when `options` do not fit the element. */
  createExpress(deps: ExpressDeps, options: unknown): ExpressCheckoutElement;
}

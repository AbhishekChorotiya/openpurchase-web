// What the loader needs from the wallet code, which lives apart in `loader/wallets` and is installed by the composition root only (`entry/main.ts`).
import type {
  AvailablePaymentMethod,
  ConfirmResult,
  ExpressCheckoutElement,
  OpElement,
  PaymentElement,
  PaymentElementChangeEvent,
  PaymentElementUpdateOptions,
} from "@openpurchase/core/public";

import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import type { ControllerLink } from "./controller-link.js";
import type { PresentationStore } from "../presentation/presentation-store.js";

export interface ExpressDependencies {
  readonly controller: ControllerLink;
  readonly presentation: PresentationStore;
  readonly controllerId: string;
  /** Creates the express frame, the same way every other element frame is made. */
  readonly createFrame: CreateElementFrame;
  /** Finishes the held approval `holdId`; always a value. */
  resume(holdId: string): Promise<ConfirmResult>;
  /** Called once the element is destroyed, so the session can create another. */
  onDestroyed(): void;
  /** Called whenever an express frame ends, however it ended (a wallet page that failed, an unmount, a destroy). */
  onEnd?(): void;
  /** Called with each height the express frame takes. */
  onResize?(heightPx: number): void;
  /** Called when a reloaded express frame is about to be linked again: it shows no button yet. */
  onReload?(): void;
}

/** The payment frame's element: what the payment element is without its wallet strip. */
type PaymentBase = OpElement<PaymentElementChangeEvent, PaymentElementUpdateOptions> & {
  collapse(): void;
  /** Tells the payment frame about the strip above it; resent when the frame is linked again. */
  strip(hint: StripHint): void;
};

export interface PaymentDependencies extends Omit<
  ExpressDependencies,
  "onDestroyed" | "onEnd" | "onResize" | "onReload"
> {
  /** The payment's methods as the session mirror has them now. */
  paymentMethods(): readonly AvailablePaymentMethod[];
  /** The payment frame's element, which claims the payment slot. @throws IntegrationError `element_conflict`, `invalid_option` */
  createBase(options: object): PaymentBase;
}

export interface WalletsExtension {
  /** @throws IntegrationError `invalid_option` when `options` do not fit the element. */
  createExpress(dependencies: ExpressDependencies, options: unknown): ExpressCheckoutElement;
  /** The payment element: the payment frame, and above it the wallet strip when the payment offers a wallet. @throws IntegrationError `invalid_option` */
  createPayment(dependencies: PaymentDependencies, options: unknown): PaymentElement;
}

"use client";

import type {
  WalletApproveEvent,
  WalletCancelEvent,
  WalletClickEvent,
  ExpressCheckoutElement as ExpressCheckoutHandle,
  WalletOptions,
  WalletReadyEvent,
} from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement } from "./secure-element.js";

/**
 * Props of {@link ExpressCheckoutElement}.
 * @since 0.1.0
 */
export interface ExpressCheckoutElementProps {
  /** Options; all but `confirmation` apply live, a change of `confirmation` recreates the element and abandons a wallet sheet or held approval that is open. */
  readonly options?: WalletOptions | undefined;
  /** Fires once the wallets that can pay are known; `wallets` is empty when none can. */
  readonly onReady?: ((event: WalletReadyEvent) => void) | undefined;
  /** The customer clicked a wallet button. A notification: it cannot change or block the sheet. */
  readonly onClick?: ((event: WalletClickEvent) => void) | undefined;
  /** A wallet sheet closed without a payment, or a manual approval expired (`reason: "expired"`). */
  readonly onCancel?: ((event: WalletCancelEvent) => void) | undefined;
  /** With `confirmation: "manual"` only: the customer approved; call `event.confirm()` in time. Without a handler nothing is charged. */
  readonly onApprove?: ((event: WalletApproveEvent) => void) | undefined;
  /** Receives the element handle once mounted (object or callback ref). */
  readonly ref?: Ref<ExpressCheckoutHandle> | undefined;
  /** Class of the `div` the element is mounted into: it styles the box around the SDK's frame, not what is inside it. */
  readonly className?: string | undefined;
  /** Inline style of that `div`. A `minHeight` here wins over `fallbackHeight` while the element loads. */
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until ready. No default: the element is 0 px high until a wallet can pay. */
  readonly fallbackHeight?: number | undefined;
}

function bindExpressEvents(
  element: ExpressCheckoutHandle,
  current: () => ExpressCheckoutElementProps,
): readonly (() => void)[] {
  return [
    element.on("ready", (event) => {
      current().onReady?.(event);
    }),
    element.on("click", (event) => {
      current().onClick?.(event);
    }),
    element.on("cancel", (event) => {
      current().onCancel?.(event);
    }),
    element.on("approve", (event) => {
      current().onApprove?.(event);
    }),
  ];
}

/**
 * The wallet buttons (Apple Pay, Google Pay, PayPal) that can pay, in the SDK's own frame.
 * Must be inside a `PaymentSessionProvider`; one per session, next to a `PaymentElement` or `Card`.
 * @since 0.1.0
 */
export function ExpressCheckoutElement(props: ExpressCheckoutElementProps): ReactElement {
  return (
    <SecureElement<ExpressCheckoutHandle, ExpressCheckoutElementProps>
      {...props}
      type="expressCheckout"
      events={props}
      bind={bindExpressEvents}
      create={(elements) => elements.create("expressCheckout", props.options)}
      recreateKey={props.options?.confirmation ?? "auto"}
    />
  );
}

"use client";

import type {
  WalletApproveEvent,
  WalletCancelEvent,
  WalletClickEvent,
  WalletReadyEvent,
  PaymentElement as PaymentElementHandle,
  PaymentElementChangeEvent,
  PaymentElementOptions,
  WalletOptions,
} from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement, bindFieldEvents } from "./secure-element.js";

/**
 * Props of {@link PaymentElement}.
 * @since 0.1.0
 */
export interface PaymentElementProps {
  /** Options; all but `layout` and `wallets.confirmation` apply live, a change of either recreates the element (the selection is lost). */
  readonly options?: PaymentElementOptions | undefined;
  /** Fires once the element is interactive. */
  readonly onReady?: (() => void) | undefined;
  /** Fires when the customer edits or chooses; never values, brand or last four digits. */
  readonly onChange?: ((event: PaymentElementChangeEvent) => void) | undefined;
  /** Fires once the wallets that can pay are known; never when the element shows no wallet strip. */
  readonly onWalletsReady?: ((event: WalletReadyEvent) => void) | undefined;
  /** The customer clicked a wallet button. A notification: it cannot change or block the sheet. */
  readonly onWalletClick?: ((event: WalletClickEvent) => void) | undefined;
  /** A wallet sheet closed without a payment, or a manual approval expired (`reason: "expired"`). */
  readonly onWalletCancel?: ((event: WalletCancelEvent) => void) | undefined;
  /** With `wallets: { confirmation: "manual" }` only: the customer approved; call `event.confirm()` in time. */
  readonly onWalletApprove?: ((event: WalletApproveEvent) => void) | undefined;
  /** Receives the element handle once mounted. */
  readonly ref?: Ref<PaymentElementHandle> | undefined;
  /** Class of the `div` the element is mounted into: it styles the box around the SDK's frame, not what is inside it. */
  readonly className?: string | undefined;
  /** Inline style of that `div`. A `minHeight` here wins over `fallbackHeight` while the element loads. */
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until ready, so the page does not shift. */
  readonly fallbackHeight?: number | undefined;
}

/** Height reserved until the element is ready, unless `fallbackHeight` says otherwise. */
const DEFAULT_FALLBACK_HEIGHT = 240;

function bindPaymentEvents(
  element: PaymentElementHandle,
  current: () => PaymentElementProps,
): readonly (() => void)[] {
  return [
    ...bindFieldEvents(element, current),
    element.on("walletsready", (event) => {
      current().onWalletsReady?.(event);
    }),
    element.on("walletclick", (event) => {
      current().onWalletClick?.(event);
    }),
    element.on("walletcancel", (event) => {
      current().onWalletCancel?.(event);
    }),
    element.on("walletapprove", (event) => {
      current().onWalletApprove?.(event);
    }),
  ];
}

/** Every `wallets` key but `confirmation`; `satisfies` makes a new `WalletOptions` key a compile error until it is added here. */
const LIVE_WALLET_KEYS = {
  wallets: true,
  order: true,
  buttons: true,
  collect: true,
} satisfies Record<Exclude<keyof WalletOptions, "confirmation">, true>;

/**
 * The options the element applies live: `wallets` without `confirmation` (fixed at creation), each live key named so that one
 * removed from `wallets` reaches `update()` as `undefined`, which resets it (`update({ wallets })` merges the keys it is given).
 */
function liveOptions(options: PaymentElementOptions | undefined): object | undefined {
  const wallets = options?.wallets;
  if (options === undefined || wallets === undefined) return options;
  return {
    ...options,
    wallets: Object.fromEntries(
      Object.keys(LIVE_WALLET_KEYS).map((key) => [key, Reflect.get(Object(wallets), key)]),
    ),
  };
}

/**
 * The payment's methods, saved cards and fields in the SDK's own frame; what the customer enters never
 * reaches your page. Inside a `PaymentSessionProvider`, not next to a `Card`.
 * @since 0.1.0
 */
export function PaymentElement({
  fallbackHeight = DEFAULT_FALLBACK_HEIGHT,
  ...props
}: PaymentElementProps): ReactElement {
  return (
    <SecureElement<PaymentElementHandle, PaymentElementProps>
      type="payment"
      events={props}
      bind={bindPaymentEvents}
      create={(elements) => elements.create("payment", props.options)}
      recreateKey={`${props.options?.layout ?? "tabs"}|${props.options?.wallets?.confirmation ?? "auto"}`}
      fallbackHeight={fallbackHeight}
      {...props}
      options={liveOptions(props.options)}
    />
  );
}

"use client";

import type {
  PaymentElement as PaymentElementHandle,
  PaymentElementChangeEvent,
  PaymentElementOptions,
} from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement } from "./secure-element.js";

/**
 * Props of {@link PaymentElement}.
 * @since 0.1.0
 */
export interface PaymentElementProps {
  /** Options; all but `layout` and `walletConfirmation` apply live, a change of either recreates the element (the selection is lost). */
  readonly options?: PaymentElementOptions | undefined;
  /** Fires once the element is interactive. */
  readonly onReady?: (() => void) | undefined;
  /** Fires when the customer edits or chooses; never values, brand or last four digits. */
  readonly onChange?: ((event: PaymentElementChangeEvent) => void) | undefined;
  /** Receives the element handle once mounted. */
  readonly ref?: Ref<PaymentElementHandle> | undefined;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until ready, so the page does not shift. */
  readonly fallbackHeight?: number | undefined;
}

/** Height reserved until the element is ready, unless `fallbackHeight` says otherwise. */
const DEFAULT_FALLBACK_HEIGHT = 240;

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
    <SecureElement<PaymentElementHandle, PaymentElementChangeEvent>
      type="payment"
      create={(elements) => elements.create("payment", props.options)}
      recreateKey={`${props.options?.layout ?? "tabs"}|${props.options?.walletConfirmation ?? "auto"}`}
      fallbackHeight={fallbackHeight}
      {...props}
    />
  );
}

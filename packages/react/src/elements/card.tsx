"use client";

import type { CardElement, CardElementChangeEvent, CardElementOptions } from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement, bindFieldEvents } from "./secure-element.js";

/**
 * Props of {@link Card}.
 * @since 0.1.0
 */
export interface CardProps {
  /** Options of the element. A later change is applied with `element.update()`, so what the customer typed stays. */
  readonly options?: CardElementOptions | undefined;
  /** Fires once the field is interactive. */
  readonly onReady?: (() => void) | undefined;
  /** Fires when the customer edits the field; the payload is core's, never card data. */
  readonly onChange?: ((event: CardElementChangeEvent) => void) | undefined;
  /** Receives the element handle once mounted (object or callback ref). */
  readonly ref?: Ref<CardElement> | undefined;
  /** Class of the `div` the element is mounted into: it styles the box around the SDK's frame, not what is inside it. */
  readonly className?: string | undefined;
  /** Inline style of that `div`. A `minHeight` here wins over `fallbackHeight` while the element loads. */
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until the field is ready (server render included), so the page does not shift. */
  readonly fallbackHeight?: number | undefined;
}

/**
 * The combined card number, expiry and security code field.
 * Must be inside a `PaymentSessionProvider`.
 * @since 0.1.0
 */
export function Card(props: CardProps): ReactElement {
  return (
    <SecureElement<CardElement, CardProps>
      type="card"
      events={props}
      bind={bindFieldEvents}
      create={(elements) => elements.create("card", props.options)}
      {...props}
    />
  );
}

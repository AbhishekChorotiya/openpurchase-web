"use client";

import type { CardFieldChangeEvent, CardFieldElement, CardFieldOptions } from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement, bindFieldEvents } from "./secure-element.js";

/**
 * Props of {@link CardholderName}.
 * @since 0.1.0
 */
export interface CardholderNameProps {
  /** Options of the element. A later change is applied with `element.update()`, so what the customer typed stays. */
  readonly options?: CardFieldOptions | undefined;
  /** Fires once the field is interactive. */
  readonly onReady?: (() => void) | undefined;
  /** Fires when the customer edits the field; the payload is core's, never card data. */
  readonly onChange?: ((event: CardFieldChangeEvent) => void) | undefined;
  /** Receives the element handle once mounted (object or callback ref). */
  readonly ref?: Ref<CardFieldElement> | undefined;
  /** Class of the `div` the element is mounted into: it styles the box around the SDK's frame, not what is inside it. */
  readonly className?: string | undefined;
  /** Inline style of that `div`. A `minHeight` here wins over `fallbackHeight` while the element loads. */
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until the field is ready (server render included), so the page does not shift. */
  readonly fallbackHeight?: number | undefined;
}

/**
 * The cardholder name field.
 * Must be inside a `PaymentSessionProvider`.
 * @since 0.1.0
 */
export function CardholderName(props: CardholderNameProps): ReactElement {
  return (
    <SecureElement<CardFieldElement, CardholderNameProps>
      type="cardholderName"
      events={props}
      bind={bindFieldEvents}
      create={(elements) => elements.create("cardholderName", props.options)}
      {...props}
    />
  );
}

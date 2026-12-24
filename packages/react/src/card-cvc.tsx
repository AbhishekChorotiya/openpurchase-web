"use client";

import type { CardCvcOptions, CardFieldChangeEvent, CardFieldElement } from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement, bindFieldEvents } from "./secure-element.js";

/**
 * Props of {@link CardCvc}.
 * @since 0.1.0
 */
export interface CardCvcProps {
  /** Options of the element. A later change is applied with `element.update()`, so what the customer typed stays. */
  readonly options?: CardCvcOptions | undefined;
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
 * The security code field. A saved card's code field passes its `brand` in `options`; a `brand` change recreates the element, other option changes are applied with `element.update()`.
 * Must be inside a `PaymentSessionProvider`.
 * @since 0.1.0
 */
export function CardCvc(props: CardCvcProps): ReactElement {
  return (
    <SecureElement<CardFieldElement, CardCvcProps>
      type="cardCvc"
      events={props}
      bind={bindFieldEvents}
      create={(elements) => elements.create("cardCvc", props.options)}
      recreateKey={props.options?.brand}
      {...props}
    />
  );
}

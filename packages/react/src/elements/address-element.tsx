"use client";

import type {
  AddressElement as AddressElementHandle,
  AddressElementChangeEvent,
  AddressElementOptions,
} from "@openpurchase/js";
import type { CSSProperties, ReactElement, Ref } from "react";

import { SecureElement, bindFieldEvents } from "./secure-element.js";

/**
 * Props of {@link AddressElement}.
 * @since 0.1.0
 */
export interface AddressElementProps {
  /** Options of the element. `disabled` and `defaultValues` apply with `element.update()`, so what the customer typed stays. */
  readonly options: AddressElementOptions;
  /** Fires once the fields are interactive. */
  readonly onReady?: (() => void) | undefined;
  /** Fires when the customer edits the address; the payload is core's, never address values. */
  readonly onChange?: ((event: AddressElementChangeEvent) => void) | undefined;
  /** Receives the element handle once mounted (object or callback ref). */
  readonly ref?: Ref<AddressElementHandle> | undefined;
  /** Class of the `div` the element is mounted into: it styles the box around the SDK's frame, not what is inside it. */
  readonly className?: string | undefined;
  /** Inline style of that `div`. A `minHeight` here wins over `fallbackHeight` while the element loads. */
  readonly style?: CSSProperties | undefined;
  /** Height in px reserved until the fields are ready (server render included), so the page does not shift. */
  readonly fallbackHeight?: number | undefined;
}

/** Height reserved until the element is ready, unless `fallbackHeight` says otherwise. */
const DEFAULT_FALLBACK_HEIGHT = 220;

/**
 * The billing address, shown by the SDK in its own frame: the address never reaches your page, `confirm()` sends it.
 * Must be inside a `PaymentSessionProvider`.
 * @since 0.1.0
 */
export function AddressElement({
  fallbackHeight = DEFAULT_FALLBACK_HEIGHT,
  ...props
}: AddressElementProps): ReactElement {
  return (
    <SecureElement<AddressElementHandle, AddressElementProps>
      type="address"
      events={props}
      bind={bindFieldEvents}
      create={(elements) => elements.create("address", props.options)}
      fallbackHeight={fallbackHeight}
      {...props}
    />
  );
}

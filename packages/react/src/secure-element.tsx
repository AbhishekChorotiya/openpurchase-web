"use client";

import type {
  CardCvcOptions,
  CardElement,
  CardElementOptions,
  CardFieldChangeEvent,
  CardFieldElement,
  CardNumberElement,
  CardNumberOptions,
  Elements,
  SecureFieldType,
} from "@openpurchase/js";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type Ref,
} from "react";

import { PaymentSessionContext } from "./payment-session-context.js";

/** Every element type a component wraps. */
export type AnyElement = CardElement | CardNumberElement | CardFieldElement;

/** Creation options of any element type; what each type accepts is checked by core. */
type SecureOptions = CardElementOptions | CardNumberOptions | CardCvcOptions;

/** The options `element.update()` applies live; `brand` is not one of them (it recreates the element). */
const LIVE_KEYS = ["placeholder", "disabled", "autoAdvance", "showBrandIcon"] as const;

type LiveOptions = Partial<Record<(typeof LIVE_KEYS)[number], unknown>>;

function pickLive(options: SecureOptions | undefined): LiveOptions {
  const picked: LiveOptions = {};
  for (const key of LIVE_KEYS) {
    const value = (options as LiveOptions | undefined)?.[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

export interface SecureElementProps<TElement extends AnyElement> {
  readonly type: SecureFieldType;
  readonly options?: SecureOptions | undefined;
  readonly onReady?: (() => void) | undefined;
  readonly onChange?: ((event: CardFieldChangeEvent) => void) | undefined;
  readonly ref?: Ref<TElement> | undefined;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  readonly fallbackHeight?: number | undefined;
}

function createElement(
  elements: Elements,
  type: SecureFieldType,
  options: SecureOptions | undefined,
): AnyElement {
  switch (type) {
    case "card":
      return elements.create("card", options);
    case "cardNumber":
      return elements.create("cardNumber", options);
    case "cardCvc":
      return elements.create("cardCvc", options);
    default:
      return elements.create(type, options);
  }
}

function assignRef<TElement>(ref: Ref<TElement> | undefined, value: TElement | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/**
 * The one component every element component wraps: creates the element, mounts it into a `div` it owns
 * and destroys it on cleanup. The `div` has no React children, so React never touches the iframe.
 */
export function SecureElement<TElement extends AnyElement>({
  type,
  options,
  onReady,
  onChange,
  ref,
  className,
  style,
  fallbackHeight,
}: SecureElementProps<TElement>): ReactElement {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("Card elements must be used inside <PaymentSessionProvider>.");
  const elements = context.elements;
  const brand = (options as CardCvcOptions | undefined)?.brand;

  // The element that reported `ready`, by what created it; the placeholder height applies until then.
  const [readyFor, setReadyFor] = useState<{
    readonly elements: Elements;
    readonly type: SecureFieldType;
    readonly brand: CardCvcOptions["brand"];
  } | null>(null);
  const isReady =
    readyFor?.elements === elements && readyFor.type === type && readyFor.brand === brand;

  const containerRef = useRef<HTMLDivElement>(null);
  const elementRef = useRef<TElement | null>(null);
  // The live options the element has now; recorded when it is created, so a later diff is against what it got.
  const applied = useRef<LiveOptions | null>(null);
  // Listeners and creation options are read through refs: neither resubscribes nor recreates.
  const latest = useRef({ onReady, onChange, options });
  useLayoutEffect(() => {
    latest.current = { onReady, onChange, options };
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!elements || !container) return;
    // An `IntegrationError` here is a programmer mistake: it goes to the nearest error boundary (doc 07 §3).
    const element = createElement(elements, type, latest.current.options) as TElement;
    applied.current = pickLive(latest.current.options);
    const unsubscribers = [
      element.on("ready", () => {
        setReadyFor({ elements, type, brand });
        latest.current.onReady?.();
      }),
      element.on("change", (event: CardFieldChangeEvent) => {
        latest.current.onChange?.(event);
      }),
    ];
    const release = (): void => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      element.destroy();
    };
    try {
      element.mount(container);
    } catch (error) {
      release();
      throw error;
    }
    elementRef.current = element;
    return () => {
      release();
      elementRef.current = null;
      applied.current = null;
    };
  }, [elements, type, brand]);

  // After creation, so a render that created the element finds an empty diff. A removed key goes back to
  // its default (`undefined`). An error from `update()` reaches the nearest error boundary, like creation.
  const { placeholder, disabled, autoAdvance, showBrandIcon } = (options ?? {}) as LiveOptions;
  useEffect(() => {
    const element = elementRef.current;
    const previous = applied.current;
    if (!element || !previous) return;
    const next = pickLive(latest.current.options);
    const diff: LiveOptions = {};
    let hasChanged = false;
    for (const key of LIVE_KEYS) {
      if (next[key] !== previous[key]) {
        diff[key] = next[key];
        hasChanged = true;
      }
    }
    if (!hasChanged) return;
    applied.current = next;
    (element.update as (options: LiveOptions) => void)(diff);
  }, [elements, type, brand, placeholder, disabled, autoAdvance, showBrandIcon]);

  // After the effect above, so the element exists; a changed `ref` prop re-assigns it.
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    assignRef(ref, element);
    return () => {
      assignRef(ref, null);
    };
  }, [ref, elements, type, brand]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={
        fallbackHeight === undefined || isReady ? style : { minHeight: fallbackHeight, ...style }
      }
      data-op-element={type}
    />
  );
}

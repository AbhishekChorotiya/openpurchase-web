"use client";

import type {
  AddressElement,
  CardElement,
  CardFieldElement,
  CardNumberElement,
  Elements,
  ElementType,
  MountTarget,
  ExpressCheckoutElement as ExpressCheckoutHandle,
  OpElement,
  PaymentElement as PaymentElementHandle,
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

import { PaymentSessionContext } from "../providers/payment-session-context.js";

/** Every element type a component wraps. */
export type AnyElement =
  | CardElement
  | CardNumberElement
  | CardFieldElement
  | AddressElement
  | PaymentElementHandle
  | ExpressCheckoutHandle;

/** What every element handle has in common; core checks the live options `update` receives. */
interface Hosted {
  mount(target: string | MountTarget): void;
  destroy(): void;
  on(type: "ready", listener: () => void): () => void;
  update(options: LiveOptions): void;
}

/** The options `element.update()` applies live; `brand`, `layout` and `wallets.confirmation` are not (they recreate the element). */
const LIVE_KEYS = [
  "placeholder",
  "disabled",
  "autoAdvance",
  "showBrandIcon",
  "defaultValues",
  "readOnly",
  "savedPaymentMethods",
  "saveConsent",
  "terms",
  "order",
  "include",
  "exclude",
  "wallets",
  "buttons",
  "collect",
] as const;

type LiveOptions = Partial<Record<(typeof LIVE_KEYS)[number], unknown>>;

/** What two live values are compared by: `defaultValues` by content, so a re-rendered literal is no change. */
function liveKey(value: unknown): unknown {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : value;
}

function pickLive(options: object | undefined): LiveOptions {
  const picked: LiveOptions = {};
  for (const key of LIVE_KEYS) {
    const value: unknown = options === undefined ? undefined : Reflect.get(options, key);
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

/** The listener props of a field element: `ready` and `change`. */
export interface FieldEvents<TChange> {
  readonly onReady?: (() => void) | undefined;
  readonly onChange?: ((event: TChange) => void) | undefined;
}

/** Subscribes the `ready` and `change` listeners of a field element; `current` reads the latest props. */
export function bindFieldEvents<TChange>(
  element: Pick<OpElement<TChange, never>, "on">,
  current: () => FieldEvents<TChange>,
): readonly (() => void)[] {
  return [
    element.on("ready", () => {
      current().onReady?.();
    }),
    element.on("change", (event) => {
      current().onChange?.(event);
    }),
  ];
}

export interface SecureElementProps<TElement extends AnyElement & Hosted, TEvents> {
  readonly type: ElementType;
  /** The creation options; here only the live ones are read, to diff them. */
  readonly options?: object | undefined;
  /** Creates the element of this type: the caller names the type and passes its own typed options. */
  readonly create: (elements: Elements) => TElement;
  /** What recreates the element when it changes (a saved card's `brand`, the payment element's `layout` and `wallets.confirmation`); every other option is live. */
  readonly recreateKey?: string | undefined;
  /** The component's listener props; read through a ref when an event arrives, so a new function never resubscribes. */
  readonly events: TEvents;
  /** Subscribes the element's events to `events` (`current` reads the latest) and returns the unsubscribers. */
  readonly bind: (element: TElement, current: () => TEvents) => readonly (() => void)[];
  readonly ref?: Ref<TElement> | undefined;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  readonly fallbackHeight?: number | undefined;
}

function assignRef<TElement>(ref: Ref<TElement> | undefined, value: TElement | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/**
 * The one component every element component wraps: creates the element, mounts it into a `div` it owns
 * and destroys it on cleanup. The `div` has no React children, so React never touches the iframe.
 */
export function SecureElement<TElement extends AnyElement & Hosted, TEvents>({
  type,
  options,
  create,
  recreateKey,
  events,
  bind,
  ref,
  className,
  style,
  fallbackHeight,
}: SecureElementProps<TElement, TEvents>): ReactElement {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("Card elements must be used inside <PaymentSessionProvider>.");
  const { session, elements } = context;

  // The element that reported `ready`, by what created it; the placeholder height applies until then.
  const [readyFor, setReadyFor] = useState<{
    readonly elements: Elements;
    readonly type: ElementType;
    readonly recreateKey: string | undefined;
  } | null>(null);
  const isReady =
    readyFor?.elements === elements &&
    readyFor.type === type &&
    readyFor.recreateKey === recreateKey;

  const containerRef = useRef<HTMLDivElement>(null);
  const elementRef = useRef<TElement | null>(null);
  // The live options the element has now; recorded when it is created, so a later diff is against what it got.
  const applied = useRef<LiveOptions | null>(null);
  // Listeners and creation options are read through refs: neither resubscribes nor recreates.
  const latest = useRef({ events, options, create });
  useLayoutEffect(() => {
    latest.current = { events, options, create };
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!elements || !container) return;
    // An `IntegrationError` here is a programmer mistake: it goes to the nearest error boundary (doc 07 §3).
    const element = latest.current.create(elements);
    applied.current = pickLive(latest.current.options);
    const unsubscribers: (() => void)[] = [];
    const release = (): void => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      element.destroy();
    };
    try {
      unsubscribers.push(
        element.on("ready", () => {
          setReadyFor({ elements, type, recreateKey });
        }),
        ...bind(element, () => latest.current.events),
      );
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
  }, [elements, type, recreateKey, bind]);

  // After creation, so a render that created the element finds an empty diff. A removed key goes back to
  // its default (`undefined`). An error from `update()` reaches the nearest error boundary, like creation. A session that
  // ended by itself (the SDK's frame was lost) has destroyed its elements under us: nothing is left to update.
  const liveSignature = JSON.stringify(pickLive(options));
  useEffect(() => {
    const element = elementRef.current;
    const previous = applied.current;
    if (!element || !previous || session?.state === "destroyed") return;
    const next = pickLive(latest.current.options);
    const diff: LiveOptions = {};
    let hasChanged = false;
    for (const key of LIVE_KEYS) {
      if (liveKey(next[key]) !== liveKey(previous[key])) {
        diff[key] = next[key];
        hasChanged = true;
      }
    }
    if (!hasChanged) return;
    applied.current = next;
    element.update(diff);
  }, [session, elements, type, recreateKey, liveSignature]);

  // After the effect above, so the element exists; a changed `ref` prop re-assigns it.
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    assignRef(ref, element);
    return () => {
      assignRef(ref, null);
    };
  }, [ref, elements, type, recreateKey]);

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

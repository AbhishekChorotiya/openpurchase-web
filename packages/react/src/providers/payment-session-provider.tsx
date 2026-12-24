"use client";

import type {
  ElementsOptions,
  OpenPurchase,
  PaymentSession,
  SessionCredential,
} from "@openpurchase/js";
import { useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { OpContext } from "./op-context.js";
import {
  PaymentSessionContext,
  type PaymentSessionContextValue,
} from "./payment-session-context.js";

/**
 * Props of {@link PaymentSessionProvider}.
 * @since 0.1.0
 */
export interface PaymentSessionProviderProps {
  /**
   * The payment's credential: its `client_secret`, or an SDK authorization token. Changing it destroys
   * the current session and starts another.
   */
  readonly sessionOptions: SessionCredential;
  /**
   * Appearance and locale of the session's elements. Applied when the session is ready; a later change
   * is passed to `elements.update()` as is (an omitted key stays, `{}` resets a key).
   */
  readonly elementsOptions?: ElementsOptions;
  /** The part of your page that pays this payment: the element components and session hooks work inside it. */
  readonly children?: ReactNode;
}

interface Settled {
  // The start this value belongs to: after A -> B -> A, the first A's value must not come back.
  readonly entry: Entry;
  readonly value: PaymentSessionContextValue;
}

/** One session start, shared by the effect runs that StrictMode (or Fast Refresh) repeats. */
interface Entry {
  readonly op: OpenPurchase;
  readonly key: string;
  readonly controller: AbortController;
  readonly promise: Promise<PaymentSession>;
  /** Set once the session loaded and the entry was not disposed. */
  session: PaymentSession | null;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const LOADING: PaymentSessionContextValue = { session: null, elements: null, state: "loading" };

function startEntry(op: OpenPurchase, key: string, credential: SessionCredential): Entry {
  const controller = new AbortController();
  // A synchronous throw becomes a rejection, so it ends in state `error` like any other failure.
  const promise = new Promise<PaymentSession>((resolve) => {
    resolve(op.initPaymentSession({ ...credential, signal: controller.signal }));
  }).then((session) => {
    // A session that finished loading after cancel or unmount is destroyed and never used.
    if (controller.signal.aborted) session.destroy();
    return session;
  });
  const entry: Entry = { op, key, controller, promise, session: null, timer: undefined };
  promise.then(
    (session) => {
      if (!controller.signal.aborted) entry.session = session;
    },
    // The effect that waits on the promise handles the rejection.
    noop,
  );
  return entry;
}

function isDisposed(entry: Entry): boolean {
  return entry.controller.signal.aborted;
}

function disposeEntry(entry: Entry): void {
  if (isDisposed(entry)) return;
  clearTimeout(entry.timer);
  entry.controller.abort();
  entry.session?.destroy();
}

function noop(): void {
  // Intentionally empty.
}

function stringifyOptions(options: ElementsOptions | undefined): string {
  return JSON.stringify(options ?? null);
}

/**
 * Creates the payment session for one credential and provides it, and its secure elements, to the
 * element components and hooks below. The first render is `loading`, on the server and in the browser.
 *
 * Under React's StrictMode double effects the session starts once. Credentials are never logged.
 * @since 0.1.0
 */
export function PaymentSessionProvider({
  sessionOptions,
  elementsOptions,
  children,
}: PaymentSessionProviderProps): ReactElement {
  const opContext = useContext(OpContext);
  const op = opContext?.op ?? null;
  const clientSecret = "clientSecret" in sessionOptions ? sessionOptions.clientSecret : undefined;
  const sdkAuthorization =
    "sdkAuthorization" in sessionOptions ? sessionOptions.sdkAuthorization : undefined;
  const key = clientSecret === undefined ? `a:${sdkAuthorization}` : `s:${clientSecret}`;

  const [settled, setSettled] = useState<Settled | null>(null);
  const entryRef = useRef<Entry | null>(null);
  const elementsOptionsRef = useRef(elementsOptions);
  const appliedKeyRef = useRef<string | null>(null);
  const optionsKey = stringifyOptions(elementsOptions);

  useEffect(() => {
    elementsOptionsRef.current = elementsOptions;
  });

  useEffect(() => {
    if (!op) return;
    let credential: SessionCredential;
    if (clientSecret !== undefined) credential = { clientSecret };
    else if (sdkAuthorization !== undefined) credential = { sdkAuthorization };
    else return;

    let entry = entryRef.current;
    if (entry?.op === op && entry.key === key && !isDisposed(entry)) {
      // StrictMode (or a hidden-then-shown subtree): the same credential reuses the pending session.
      clearTimeout(entry.timer);
    } else {
      // A different credential destroys the old session immediately.
      if (entry) {
        // Cleared first: the old session's last notification (`destroyed`) must not reach consumers as the state.
        setSettled(null);
        disposeEntry(entry);
      }
      entry = startEntry(op, key, credential);
      entryRef.current = entry;
    }
    const current = entry;

    let isActive = true;
    const publish = (value: PaymentSessionContextValue): void => {
      setSettled({ entry: current, value });
    };

    current.promise.then(
      (session) => {
        if (!isActive || isDisposed(current)) return;
        try {
          const elements = session.elements(elementsOptionsRef.current);
          appliedKeyRef.current = stringifyOptions(elementsOptionsRef.current);
          publish({ session, elements, state: session.state });
        } catch (error) {
          publish({ session, elements: null, state: "error", error });
        }
      },
      (error: unknown) => {
        if (!isActive || isDisposed(current)) return;
        publish({ session: null, elements: null, state: "error", error });
      },
    );

    return () => {
      isActive = false;
      // Deferred so that StrictMode's immediate remount can reuse the session; a real unmount destroys it.
      current.timer = setTimeout(() => {
        if (entryRef.current === current) entryRef.current = null;
        disposeEntry(current);
      }, 0);
    };
  }, [op, key, clientSecret, sdkAuthorization]);

  const isCurrent =
    settled?.entry.op === op && settled.entry.key === key && !isDisposed(settled.entry);
  const started = isCurrent ? settled.value : LOADING;
  const value: PaymentSessionContextValue =
    opContext?.state === "error"
      ? { session: null, elements: null, state: "error", error: opContext.error }
      : started;
  const elements = value.elements;

  // A later change of `elementsOptions` goes to core's `elements.update()` unchanged.
  useEffect(() => {
    const next = elementsOptionsRef.current;
    if (!elements || !next || appliedKeyRef.current === optionsKey) return;
    appliedKeyRef.current = optionsKey;
    try {
      elements.update(next);
    } catch (error) {
      setSettled((previous) =>
        previous?.value.elements === elements
          ? { ...previous, value: { ...previous.value, state: "error", error } }
          : previous,
      );
    }
  }, [elements, optionsKey]);

  return <PaymentSessionContext value={value}>{children}</PaymentSessionContext>;
}

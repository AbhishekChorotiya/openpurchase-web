// A listener set whose listeners cannot break each other: a throwing one is reported, the rest still run.
import { IntegrationError } from "@openpurchase/core/public";

/**
 * Calls `listener` and reports a throw to the page's error handler instead of unwinding the caller.
 * SECURITY: only the error is reported; the data a listener received is never logged.
 */
export function callSafely<T>(listener: (data: T) => void, data: T): void {
  try {
    listener(data);
  } catch (error) {
    if (typeof reportError === "function") reportError(error);
    else
      queueMicrotask(() => {
        throw error;
      });
  }
}

export interface Emitter<T> {
  /** Adds a listener; returns what removes it. */
  add(listener: (data: T) => void): () => void;
  /** Calls every listener in the order added; one added during the call waits for the next, one removed during it is skipped. */
  readonly emit: (data: T) => void;
  clear(): void;
}

/** One emitter per event type of `Events`. */
export type Emitters<Events> = { readonly [Type in keyof Events]: Emitter<Events[Type]> };

/**
 * Adds `listener` to the emitter for `type`, wrapped per registration: a function added twice is two listeners with their own unsubscribe.
 * `emitters` is a mapped type of the events, so the listener's data type follows `type` without an assertion.
 */
export function addListener<Events, K extends keyof Events>(
  emitters: Emitters<Events>,
  type: K,
  listener: (data: Events[K]) => void,
): () => void {
  return emitters[type].add((data) => {
    listener(data);
  });
}

/** `on()` of an element with several emitters: `addListener` for a JS caller's type and listener too. */
export function listen<Events, K extends keyof Events>(
  emitters: Emitters<Events>,
  type: K,
  listener: (data: Events[K]) => void,
): () => void {
  // A JS caller may pass anything.
  if (!Object.hasOwn(emitters, type) || typeof listener !== "function") {
    throw new IntegrationError("invalid_option", "on(): unknown event type or listener.");
  }
  return addListener(emitters, type, listener);
}

export function createEmitter<T>(): Emitter<T> {
  const listeners = new Set<(data: T) => void>();
  return {
    add: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (data) => {
      // A listener removed or cleared by an earlier one in this call is skipped.
      for (const listener of [...listeners])
        if (listeners.has(listener)) callSafely(listener, data);
    },
    clear: () => {
      listeners.clear();
    },
  };
}

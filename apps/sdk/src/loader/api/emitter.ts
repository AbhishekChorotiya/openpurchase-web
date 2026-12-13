// A listener set whose listeners cannot break each other: a throwing one is reported, the rest still run.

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
  emit(data: T): void;
  clear(): void;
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

// A reply that renews itself: a 200 ms trailing debounce on the key (the customer's country), one request in flight
// (an older one is aborted and its reply dropped), and retries while the answer is incomplete. The address store and
// every payment method's projection are one specialisation each.

const DEBOUNCE_MS = 200;
const RETRY_MS: readonly number[] = [2000, 5000, 10_000];
// How long a confirm waits for a request in flight before it answers with what the frame has.
const SETTLE_MS = 3000;

export interface LatestRequestOptions<TKey extends string, TReply> {
  /** Asks for the reply of `key` (absent for the first ask) in the frame's locale; it rejects when the answer is unavailable. */
  request: (key: TKey | undefined, locale: string, signal: AbortSignal) => Promise<TReply>;
  /** The key a reply belongs to, when it names one. */
  keyOf: (reply: TReply) => TKey | undefined;
  /** An incomplete reply is asked for again later. */
  isComplete: (reply: TReply) => boolean;
  /** The frame's current locale tag. */
  locale: () => string;
  /** Called once, the first time a request fails. */
  onUnavailable: () => void;
}

export interface LatestRequest<TKey extends string, TReply> {
  get: () => TReply | undefined;
  subscribe: (listener: () => void) => () => void;
  /** Runs synchronously with each new reply, before `subscribe` listeners, so a form applies values in the reply handler. */
  onApply: (listener: (reply: TReply) => void) => () => void;
  /** The key changed; ignored when it equals the last request's. */
  change: (key: TKey) => void;
  /** Asks again now, for the last key. */
  refresh: () => void;
  /** Asks again when the locale changed since the last request. */
  relocalize: () => void;
  /** Sends a pending change and waits (briefly) for the request in flight. */
  settle: () => Promise<void>;
  dispose: () => void;
}

function within(ms: number, promise: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function createLatestRequest<TKey extends string, TReply>(
  options: LatestRequestOptions<TKey, TReply>,
): LatestRequest<TKey, TReply> {
  const listeners = new Set<() => void>();
  const applyListeners = new Set<(reply: TReply) => void>();
  let current: TReply | undefined;
  let counter = 0;
  let controller: AbortController | undefined;
  let inflight: Promise<void> = Promise.resolve();
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryIndex = 0;
  // The key of the last request, and the one of the last reply that arrived (what the reply belongs to).
  let lastKey: TKey | undefined;
  let committedKey: TKey | undefined;
  let pendingKey: TKey | undefined;
  let lastLocale = "";
  let isUnreported = true;
  let isDisposed = false;

  const scheduleRetry = (): boolean => {
    const delay = RETRY_MS[retryIndex];
    if (delay === undefined) return false;
    retryIndex += 1;
    retry = setTimeout(() => {
      run(lastKey);
    }, delay);
    return true;
  };

  const commit = (reply: TReply, requested: TKey | undefined): void => {
    const own = options.keyOf(reply);
    current = reply;
    committedKey = requested ?? own;
    if (own !== undefined) lastKey = own;
    if (options.isComplete(reply)) retryIndex = 0;
    else scheduleRetry();
    for (const listener of [...applyListeners]) listener(reply);
    for (const listener of [...listeners]) listener();
  };

  const fail = (): void => {
    if (isUnreported) {
      isUnreported = false;
      options.onUnavailable();
    }
    // A failed request retries too when the reply is complete: it may belong to another key than the one shown.
    // Out of retries, the key goes back to the one the reply belongs to, so choosing the failed one again asks again.
    if (!scheduleRetry()) lastKey = committedKey;
  };

  function run(key: TKey | undefined): void {
    clearTimeout(retry);
    controller?.abort();
    counter += 1;
    const mine = counter;
    const next = new AbortController();
    controller = next;
    if (key !== undefined) lastKey = key;
    const locale = options.locale();
    lastLocale = locale;
    inflight = options.request(key, locale, next.signal).then(
      (reply) => {
        if (mine === counter && !isDisposed) commit(reply, key);
      },
      () => {
        // A superseded or disposed request ends here without a warning.
        if (mine === counter && !isDisposed) fail();
      },
    );
  }

  const flush = (): void => {
    clearTimeout(debounce);
    debounce = undefined;
    const key = pendingKey;
    pendingKey = undefined;
    run(key ?? lastKey);
  };

  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onApply(listener) {
      applyListeners.add(listener);
      return () => applyListeners.delete(listener);
    },
    change(key) {
      if (key === lastKey) {
        clearTimeout(debounce);
        debounce = undefined;
        pendingKey = undefined;
        return;
      }
      if (key === pendingKey) return;
      pendingKey = key;
      clearTimeout(debounce);
      debounce = setTimeout(flush, DEBOUNCE_MS);
    },
    refresh() {
      retryIndex = 0;
      flush();
    },
    relocalize() {
      if (options.locale() !== lastLocale) flush();
    },
    async settle() {
      if (debounce !== undefined) flush();
      await within(SETTLE_MS, inflight);
    },
    dispose() {
      isDisposed = true;
      counter += 1;
      controller?.abort();
      clearTimeout(debounce);
      clearTimeout(retry);
      listeners.clear();
      applyListeners.clear();
    },
  };
}

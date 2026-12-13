// The frame's current projection and the requests that renew it: a 200 ms trailing debounce on the country, one
// request in flight (an older one is aborted and its reply dropped), and retries while the configuration is incomplete.
import { markSensitive } from "@openpurchase/core/lib";

import type { Projection, ProjectReply, ProjectRequest } from "./types.js";

const DEBOUNCE_MS = 200;
const RETRY_MS: readonly number[] = [2000, 5000, 10_000];
// How long a confirm waits for a projection in flight before it answers with what the frame has.
const SETTLE_MS = 3000;
const TWO_LETTERS = /^[A-Za-z]{2}$/;

export interface ProjectionStoreOptions {
  request: (payload: ProjectRequest, signal: AbortSignal) => Promise<ProjectReply>;
  enrich: (
    reply: ProjectReply,
    locale: string,
    requestedCountry: string | undefined,
  ) => Promise<Projection>;
  /** The frame's current locale tag. */
  locale: () => string;
  /** Called once, the first time a request fails. */
  onUnavailable: () => void;
}

export interface ProjectionStore {
  get: () => Projection | undefined;
  subscribe: (listener: () => void) => () => void;
  /** Runs synchronously with each new projection, before `subscribe` listeners, so the form applies values in the reply handler. */
  onApply: (listener: (projection: Projection) => void) => () => void;
  /** The customer's country changed; ignored unless it is two letters and differs from the last request's. */
  countryChanged: (country: string) => void;
  /** Asks again now, for the last country. */
  refresh: () => void;
  /** Asks again when the locale changed since the last request. */
  relocalize: () => void;
  /** Sends a pending country change and waits (briefly) for the request in flight. */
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

export function createProjectionStore(options: ProjectionStoreOptions): ProjectionStore {
  const listeners = new Set<() => void>();
  const applyListeners = new Set<(projection: Projection) => void>();
  let current: Projection | undefined;
  let counter = 0;
  let controller: AbortController | undefined;
  let inflight: Promise<void> = Promise.resolve();
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryIndex = 0;
  // The country of the last request, and the one of the last projection that arrived (what the fields belong to).
  let lastCountry: string | undefined;
  let committedCountry: string | undefined;
  let pendingCountry: string | undefined;
  let lastLocale = "";
  let isUnreported = true;
  let isDisposed = false;

  const scheduleRetry = (): boolean => {
    const delay = RETRY_MS[retryIndex];
    if (delay === undefined) return false;
    retryIndex += 1;
    retry = setTimeout(() => {
      run(lastCountry);
    }, delay);
    return true;
  };

  const commit = (projection: Projection, requested: string | undefined): void => {
    current = projection;
    committedCountry = requested ?? projection.country;
    if (projection.country !== undefined) lastCountry = projection.country;
    if (projection.complete) retryIndex = 0;
    else scheduleRetry();
    for (const listener of [...applyListeners]) listener(projection);
    for (const listener of [...listeners]) listener();
  };

  const fail = (): void => {
    if (isUnreported) {
      isUnreported = false;
      options.onUnavailable();
    }
    // A failed request retries too when the fields are complete: they may belong to another country than the select shows.
    // Out of retries, the country goes back to the one the fields belong to, so choosing the failed one again asks again.
    if (!scheduleRetry()) lastCountry = committedCountry;
  };

  function run(country: string | undefined): void {
    clearTimeout(retry);
    controller?.abort();
    counter += 1;
    const mine = counter;
    const next = new AbortController();
    controller = next;
    if (country !== undefined) lastCountry = country;
    const locale = options.locale();
    lastLocale = locale;
    const payload: ProjectRequest = {
      mode: "billing",
      ...(country !== undefined && { country: markSensitive(country) }),
      locale,
    };
    inflight = options
      .request(payload, next.signal)
      .then((reply) => options.enrich(reply, locale, country))
      .then(
        (projection) => {
          if (mine === counter && !isDisposed) commit(projection, country);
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
    const country = pendingCountry;
    pendingCountry = undefined;
    run(country ?? lastCountry);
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
    countryChanged(country) {
      if (!TWO_LETTERS.test(country)) return;
      const upper = country.toUpperCase();
      if (upper === lastCountry) {
        clearTimeout(debounce);
        debounce = undefined;
        pendingCountry = undefined;
        return;
      }
      if (upper === pendingCountry) return;
      pendingCountry = upper;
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

// One projection per method, made on the method's first selection: each is the shared latest-request helper keyed by the
// customer's country (200 ms debounce, latest wins, retries while the configuration is incomplete). No timer lives here.
import { markSensitive } from "@openpurchase/core/lib";
import { isBlank, validateForm } from "@openpurchase/core/forms";
import type * as z from "zod/mini";

import { createLatestRequest, type LatestRequest } from "../../shared/frame/latest-request.js";
import { toCountryKey } from "../../shared/form-render/projection-store.js";
import type { Projection, ProjectReply } from "../../shared/form-render/types.js";
import type { paymentToController } from "../../shared/protocol/messages/controller-payment.js";
import { type MethodRef, methodKey, type Panel } from "../selection/reducer.js";

type ProjectRequest = z.input<(typeof paymentToController)["requests"]["form.project"]["request"]>;

export interface MethodProjectionsOptions {
  request: (payload: ProjectRequest, signal: AbortSignal) => Promise<ProjectReply>;
  enrich: (
    reply: ProjectReply,
    locale: string,
    requestedCountry: string | undefined,
  ) => Promise<Projection>;
  /** The frame's current locale tag. */
  locale: () => string;
  /** Called once per method, the first time its request fails. */
  onUnavailable: (method: MethodRef) => void;
  /** Runs with each projection before the form renders it, so the entries are seeded in the reply handler. */
  onApply: (projection: Projection, method: MethodRef) => void;
}

export interface MethodProjections {
  /** The projection of `method`, asking for it the first time. */
  forMethod: (method: MethodRef) => LatestRequest<string, Projection>;
  /** The projection of `method` when it has been asked for; never asks. */
  peek: (method: MethodRef) => LatestRequest<string, Projection> | undefined;
  /** The customer's country changed under `method`; ignored unless two letters and different from the last request's. */
  countryChanged: (method: MethodRef, country: string) => void;
  /** The lists or the address element's claim changed: every method asked for so far asks again. */
  refreshAll: () => void;
  relocalize: () => void;
  dispose: () => void;
}

export function createMethodProjections(options: MethodProjectionsOptions): MethodProjections {
  const stores = new Map<string, LatestRequest<string, Projection>>();
  let isDisposed = false;

  const create = (method: MethodRef): LatestRequest<string, Projection> => {
    const store = createLatestRequest<string, Projection>({
      request: (country, locale, signal) =>
        options
          .request(
            {
              category: method.category,
              type: method.type,
              ...(country !== undefined && { country: markSensitive(country) }),
              locale,
            },
            signal,
          )
          .then((reply) => options.enrich(reply, locale, country)),
      keyOf: (projection) => projection.country,
      isComplete: (projection) => projection.complete,
      locale: options.locale,
      onUnavailable: () => {
        options.onUnavailable(method);
      },
    });
    store.onApply((projection) => {
      options.onApply(projection, method);
    });
    stores.set(methodKey(method), store);
    store.refresh();
    return store;
  };

  const forMethod = (method: MethodRef): LatestRequest<string, Projection> =>
    stores.get(methodKey(method)) ?? create(method);

  return {
    forMethod,
    peek: (method) => stores.get(methodKey(method)),
    countryChanged(method, country) {
      const key = toCountryKey(country);
      if (key !== undefined && !isDisposed) forMethod(method).change(key);
    },
    refreshAll() {
      for (const store of stores.values()) store.refresh();
    },
    relocalize() {
      for (const store of stores.values()) store.relocalize();
    },
    dispose() {
      isDisposed = true;
      for (const store of stores.values()) store.dispose();
      stores.clear();
    },
  };
}

/**
 * What a method's form reports to the selection. It is settled only when its projection has arrived complete, so a
 * method with no fields is not complete before then; every other rule is core's `validateForm`.
 */
export function panelOf(projection: Projection, valueOf: (id: string) => string): Panel {
  const entries = Object.fromEntries(projection.fields.map(({ id }) => [id, valueOf(id)]));
  const isEmpty = projection.fields.every(({ id }) => isBlank(markSensitive(valueOf(id))));
  return {
    complete: projection.complete && validateForm(projection, markSensitive(entries)).length === 0,
    empty: isEmpty,
  };
}

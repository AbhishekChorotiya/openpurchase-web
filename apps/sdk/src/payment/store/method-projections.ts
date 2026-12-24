// One projection per method, made on the method's first selection: each is the shared latest-request helper keyed by the
// customer's countries (200 ms debounce, latest wins, retries while the configuration is incomplete). No timer lives here.
import { markSensitive } from "@openpurchase/core/lib";
import { isBlank, validateForm } from "@openpurchase/core/forms";
import type * as z from "zod/mini";

import { createLatestRequest, type LatestRequest } from "../../shared/frame/latest-request.js";
import { toCountryKey } from "../../shared/form-render/projection-store.js";
import type { Projection, ProjectReply, RenderField } from "../../shared/form-render/projection.js";
import { optionValue } from "../../shared/form-render/values.js";
import type { paymentToController } from "../../shared/protocol/messages/sibling/controller-payment.js";
import { type MethodRef, panelKey, type Panel } from "../selection/reducer.js";

type ProjectRequest = z.input<(typeof paymentToController)["requests"]["form.project"]["request"]>;

export interface MethodProjectionsOptions {
  request: (payload: ProjectRequest, signal: AbortSignal) => Promise<ProjectReply>;
  enrich: (
    reply: ProjectReply,
    locale: string,
    requestedCountry: string | undefined,
    requestedShippingCountry?: string,
  ) => Promise<Projection>;
  /** The frame's current locale tag. */
  locale: () => string;
  /** The entries all methods share: a request follows the countries chosen in them, under whichever method. */
  valueOf: (id: string) => string;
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
  /**
   * Asks again when a country the customer chose under `method` differs from the last request's: the billing country,
   * which changes the fields, or the shipping country, whose states the shipping state lists.
   */
  countryChanged: (method: MethodRef) => void;
  /** The lists or the address element's claim changed: every method asked for so far asks again. */
  refreshAll: () => void;
  relocalize: () => void;
  dispose: () => void;
}

// The key of one request: the billing country it names and the shipping country whose states the frame lists.
function countriesKey(billing = "", shipping = ""): string | undefined {
  const key = `${billing}|${shipping}`;
  return key === "|" ? undefined : key;
}

const isShippingCountry = (field: RenderField): boolean =>
  field.kind === "country" && field.group === "shipping_address";

// The ids of the two country fields, as the replies name them; they are the same under every method. An id no form has
// rendered holds no entry, so it names no country.
function createCountries(valueOf: (id: string) => string) {
  let billingId: string | undefined;
  let shippingId: string | undefined;
  // The country typed or chosen in the field `id`, when the form has it and it is one.
  const chosen = (id: string | undefined): string | undefined =>
    id === undefined ? undefined : toCountryKey(valueOf(id));
  return {
    note({ dependsOnCountry, fields }: Projection): void {
      billingId = dependsOnCountry ?? billingId;
      shippingId = fields.find(isShippingCountry)?.id ?? shippingId;
    },
    billing: (): string | undefined => chosen(billingId),
    shipping: (): string | undefined => chosen(shippingId),
  };
}

export function createMethodProjections(options: MethodProjectionsOptions): MethodProjections {
  const stores = new Map<string, LatestRequest<string, Projection>>();
  const countries = createCountries(options.valueOf);
  let isDisposed = false;

  const create = (method: MethodRef): LatestRequest<string, Projection> => {
    const store = createLatestRequest<string, Projection>({
      request: (key, locale, signal) => {
        const [keyed, keyedShipping] = (key?.split("|") ?? []).map(toCountryKey);
        // The entries win over the key: a method asked for late, or behind another one's choice, gets the same countries.
        const country = countries.billing() ?? keyed;
        const shippingCountry = countries.shipping() ?? keyedShipping;
        return options
          .request(
            {
              category: method.category,
              type: method.type,
              ...(country !== undefined && { country: markSensitive(country) }),
              locale,
            },
            signal,
          )
          .then((reply) => options.enrich(reply, locale, country, shippingCountry));
      },
      keyOf: (projection) => countriesKey(projection.country, projection.shippingCountry),
      isComplete: (projection) => projection.complete,
      locale: options.locale,
      onUnavailable: () => {
        options.onUnavailable(method);
      },
    });
    store.onApply((projection) => {
      countries.note(projection);
      options.onApply(projection, method);
    });
    stores.set(panelKey(method), store);
    store.refresh();
    return store;
  };

  const forMethod = (method: MethodRef): LatestRequest<string, Projection> =>
    stores.get(panelKey(method)) ?? create(method);

  return {
    forMethod,
    peek: (method) => stores.get(panelKey(method)),
    countryChanged(method) {
      const store = stores.get(panelKey(method));
      const projection = store?.get();
      if (!store || !projection || isDisposed) return;
      const key = countriesKey(
        countries.billing() ?? projection.country,
        countries.shipping() ?? projection.shippingCountry,
      );
      if (key !== undefined) store.change(key);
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
  const entries = Object.fromEntries(
    projection.fields.map((field) => [field.id, optionValue(field, valueOf(field.id))]),
  );
  const isEmpty = projection.fields.every(({ id }) => isBlank(markSensitive(valueOf(id))));
  return {
    complete: projection.complete && validateForm(projection, markSensitive(entries)).length === 0,
    empty: isEmpty,
  };
}

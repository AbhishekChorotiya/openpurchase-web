// The address frame's current projection: the shared latest-request helper keyed by the customer's country.
import { markSensitive } from "@openpurchase/core/lib";

import { createLatestRequest, type LatestRequest } from "../frame/latest-request.js";
import type { Projection, ProjectReply, ProjectRequest } from "./types.js";

const TWO_LETTERS = /^[A-Za-z]{2}$/;

/** The key of a country the customer typed: two letters, upper case; anything else is not a country yet. */
export function toCountryKey(country: string): string | undefined {
  return TWO_LETTERS.test(country) ? country.toUpperCase() : undefined;
}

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

export interface ProjectionStore extends Omit<LatestRequest<string, Projection>, "change"> {
  /** The customer's country changed; ignored unless it is two letters and differs from the last request's. */
  countryChanged: (country: string) => void;
}

export function createProjectionStore(options: ProjectionStoreOptions): ProjectionStore {
  const { change, ...store } = createLatestRequest<string, Projection>({
    request: (country, locale, signal) =>
      options
        .request(
          {
            mode: "billing",
            ...(country !== undefined && { country: markSensitive(country) }),
            locale,
          },
          signal,
        )
        .then((reply) => options.enrich(reply, locale, country)),
    keyOf: (projection) => projection.country,
    isComplete: (projection) => projection.complete,
    locale: options.locale,
    onUnavailable: options.onUnavailable,
  });
  return {
    ...store,
    countryChanged(country) {
      const key = toCountryKey(country);
      if (key !== undefined) change(key);
    },
  };
}

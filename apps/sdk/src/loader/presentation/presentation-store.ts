// Holds one Elements group's presentation, so a late frame, the overlay and `update` all see the same state.
import { SUPPORTED_UI_LOCALES } from "../../shared/locales/supported-locales.js";
import { canonicalLocales, matchLocale } from "../../shared/locales/locale.js";
import type { ParsedPresentation } from "./parse-presentation.js";

export interface PresentationStore {
  /** Everything a new frame needs: the given keys plus the requested `locale` tag. Never empty of `locale`. */
  snapshot(): Record<string, unknown>;
  /** The supported locale the frames will resolve, for `lang`/`dir` in the boot params and the frame titles. */
  bootLocale(): string;
  /** Applies validated options: a given key replaces, an omitted key stays. Listeners get only the given keys. */
  update(options: ParsedPresentation): void;
  subscribe(listener: (changes: Record<string, unknown>) => void): () => void;
}

export function createPresentationStore(page: {
  requestedLocale: string | undefined;
}): PresentationStore {
  let state: ParsedPresentation = {};
  const listeners = new Set<(changes: Record<string, unknown>) => void>();
  // Elements' own `locale` wins over the page's; `auto` and an unusable tag fall through to the browser's languages.
  const resolve = () => {
    const tags = canonicalLocales([state.locale ?? page.requestedLocale, ...navigator.languages]);
    return { tags, match: matchLocale(tags, SUPPORTED_UI_LOCALES) };
  };
  const requestedTag = (): string => {
    const { tags, match } = resolve();
    return match?.tag ?? tags[0] ?? "en";
  };
  return {
    snapshot: () => ({ ...state, locale: requestedTag() }),
    bootLocale: () => resolve().match?.locale ?? "en",
    update(options) {
      if (Object.keys(options).length === 0) return;
      state = { ...state, ...options };
      const changes = {
        ...options,
        ...(options.locale !== undefined && { locale: requestedTag() }),
      };
      for (const listener of listeners) listener(changes);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

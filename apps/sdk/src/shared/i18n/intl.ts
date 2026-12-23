// The frame-wide message formatter: one FormatJS instance, switched by `configureLocale`, with merchant overrides.
import { createIntl, createIntlCache, type IntlShape } from "@formatjs/intl";

import { en, loadCatalog, type MessageKey } from "./catalogs.js";
import { type Overrides, parseOverrides, substituteDeclared } from "./overrides.js";
import { isLocaleTag, languageOf, resolveCatalogLocale, setDocumentLocale } from "./resolve.js";

export type { MessageKey };

const cache = createIntlCache();
let tag = "en";
let catalogLocale = "en";
let intl: IntlShape = makeIntl("en", en);
let overrides: Overrides = new Map();
let version = 0;
const listeners = new Set<() => void>();

function makeIntl(locale: string, messages: Record<string, unknown>): IntlShape {
  // The English catalog sits under every locale, so a missing key shows English instead of a key name.
  return createIntl({ locale, messages: { ...en, ...messages }, onError: () => undefined }, cache);
}

/** Looks up `key` in the current locale. `values` fill only the key's own `{name}` placeholders. */
export function message(
  key: MessageKey,
  values?: Readonly<Record<string, string | number>>,
): string {
  const override = overrideFor(key, values);
  if (override !== undefined) return override;
  return intl.formatMessage({ id: key }, values);
}

function overrideFor(
  key: MessageKey,
  values: Readonly<Record<string, string | number>> | undefined,
): string | undefined {
  // Lookup order: the exact requested tag, the resolved catalog locale, then the language subtag.
  for (const candidate of [tag, catalogLocale, languageOf(tag)]) {
    const text = overrides.get(candidate.toLowerCase())?.get(key);
    if (text !== undefined) return substituteDeclared(key, text, values);
  }
  return undefined;
}

export function getLocaleVersion(): number {
  return version;
}

export function subscribeToLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface LocaleOptions {
  /** The requested tag (for example `ar-EG`); anything invalid means English. */
  readonly locale?: unknown;
  readonly localeOverrides?: unknown;
}

/** Switches the frame to `options.locale`, loading its catalog first. Returns names of dropped items. */
export async function configureLocale(
  targetDocument: Document,
  options: LocaleOptions,
): Promise<string[]> {
  const issues: string[] = [];
  const nextTag = isLocaleTag(options.locale) ? options.locale : "en";
  const nextCatalogLocale = resolveCatalogLocale(nextTag);
  const catalog = await loadCatalog(nextCatalogLocale);
  for (const key of Object.keys(en)) {
    if (!Object.hasOwn(catalog, key)) issues.push(`i18n: ${nextCatalogLocale} is missing ${key}`);
  }
  tag = nextTag;
  catalogLocale = nextCatalogLocale;
  intl = makeIntl(nextCatalogLocale, catalog);
  overrides = parseOverrides(options.localeOverrides, issues);
  setDocumentLocale(targetDocument, nextTag);
  version += 1;
  for (const listener of [...listeners]) listener();
  return issues;
}

/** The requested tag the frame currently uses. */
export function currentLocaleTag(): string {
  return tag;
}

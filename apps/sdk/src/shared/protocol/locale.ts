// Picks the UI locale from a merchant's requested tags and the browser's languages; shared by the loader and the controller.

/** The valid, canonical BCP 47 tags among `requested`, in order; `undefined` and `'auto'` are skipped. */
export function canonicalLocales(requested: readonly (string | undefined)[]): string[] {
  const tags: string[] = [];
  for (const tag of requested) {
    if (tag === undefined || tag === "auto") continue;
    try {
      tags.push(...Intl.getCanonicalLocales(tag));
    } catch {
      // Not a language tag (for example `en_US`): ignored like any unsupported request.
    }
  }
  return tags;
}

/** The first tag that a supported locale serves, by exact tag then language subtag. */
export function matchLocale(
  tags: readonly string[],
  supported: readonly string[],
): { tag: string; locale: string } | undefined {
  for (const tag of tags) {
    const locale = supported.find(
      (candidate) => candidate === tag || candidate === tag.split("-")[0],
    );
    if (locale !== undefined) return { tag, locale };
  }
  return undefined;
}

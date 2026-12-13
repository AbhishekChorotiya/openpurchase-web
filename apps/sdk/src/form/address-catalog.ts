// The frame's own strings (the form-only catalog). Plain text, no counts, so no message parser is needed.
// `localeOverrides` do not apply to these keys; field labels come from the controller with the projection.
// The hook that reads it is in `address-messages.tsx`.
import en from "@openpurchase/assets/locales/en.address.json";
import type { CatalogLocale } from "../shared/i18n/resolve.js";

export type AddressMessageKey = keyof typeof en;
type AddressCatalog = Readonly<Record<AddressMessageKey, string>>;

async function loadAddressCatalog(locale: CatalogLocale): Promise<AddressCatalog> {
  switch (locale) {
    case "ar":
      return (await import("@openpurchase/assets/locales/ar.address.json")).default;
    case "en":
      return en;
  }
}

let current: AddressCatalog = en;
const listeners = new Set<() => void>();

/** Loads the catalog of `locale` and re-renders the readers. */
export async function setAddressLocale(locale: CatalogLocale): Promise<void> {
  current = await loadAddressCatalog(locale);
  for (const listener of [...listeners]) listener();
}

export const subscribeAddressCatalog = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const currentAddressCatalog = (): AddressCatalog => current;

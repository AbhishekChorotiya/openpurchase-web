// Reads the form frame's own strings from React.
import { useSyncExternalStore } from "react";

import {
  type AddressMessageKey,
  currentAddressCatalog,
  subscribeAddressCatalog,
} from "./address-catalog.js";

/** A lookup into the current catalog. */
export function useAddressMessage(): (key: AddressMessageKey) => string {
  const catalog = useSyncExternalStore(subscribeAddressCatalog, currentAddressCatalog);
  return (key) => catalog[key];
}

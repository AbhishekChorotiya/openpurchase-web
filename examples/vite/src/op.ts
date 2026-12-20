// The SDK instance, loaded once at module level: the same promise for every render, StrictMode included.
import { loadOpenPurchase } from "@openpurchase/js";

import {
  LOCAL_MOCK_API,
  LOCAL_SDK_ORIGIN,
  LOCAL_SDK_VERSION,
  MOCK_PUBLISHABLE_KEY,
} from "./dev-config.js";

// `script` and `apiBaseUrl` come from dev-config.ts only. Real integrations use the defaults.
export const op = loadOpenPurchase(MOCK_PUBLISHABLE_KEY, {
  script: { origin: LOCAL_SDK_ORIGIN, version: LOCAL_SDK_VERSION },
  apiBaseUrl: LOCAL_MOCK_API,
});

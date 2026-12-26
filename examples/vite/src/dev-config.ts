// Fixed development constants: the local SDK build and the playground's mock backend. No env, no props.
// Real integrations use the defaults of `loadOpenPurchase` and never pass `apiBaseUrl`.
import jsPkg from "@openpurchase/js/package.json" with { type: "json" };

export const LOCAL_SDK_ORIGIN = "http://localhost:9050";
export const LOCAL_MOCK_API = "http://localhost:5252";
// The local SDK build serves dist/v<version>/; same source as apps/sdk/out-directories.js.
export const LOCAL_SDK_VERSION = jsPkg.version;
// Public test value, copied from apps/playground/server/playground-constants.ts.
export const MOCK_PUBLISHABLE_KEY = "pk_snd_00000000000000000000000000000000";
export const APP_ORIGIN = "http://localhost:5173";

// Fixed local constants for this example (mock backend only; no .env and no URL knobs).
// Real integrations use the loadOpenPurchase defaults and never pass `script` or `apiBaseUrl`.
// The mock secret key lives in lib/mock-backend.ts (server only); nothing secret belongs in this file.
import jsPackage from "@openpurchase/js/package.json" with { type: "json" };

/** Local SDK dev server: `pnpm --filter @openpurchase/sdk dev`. */
export const LOCAL_SDK_ORIGIN = "http://localhost:9050";
/** Playground server's mock API: `pnpm --filter @repo/playground dev`. */
export const LOCAL_MOCK_API = "http://localhost:5252";
/** This example's own origin, used for the payment's return URL. */
export const APP_ORIGIN = "http://localhost:3000";
/** Public test value, same as apps/playground/server/playground-constants.ts. */
export const MOCK_PUBLISHABLE_KEY = "pk_snd_0123456789abcdef0123456789abcdef"; // gitleaks:allow
/** The local SDK build serves dist/v<version>/. */
export const SDK_VERSION: string = jsPackage.version;

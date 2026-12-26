// The version of this build and the folders it goes to. Apart from build-config.js, so the checks that only need a folder load no zod.
import jsPkg from "@openpurchase/js/package.json" with { type: "json" };

// The `@openpurchase/js` release version; this package itself is never published or bumped.
export const VERSION = jsPkg.version;
export const OUT_DIRECTORY = `dist/v${VERSION}`;
// The wallet pages are served from the wallet origin; a release sync of `dist/` must never publish them on the SDK origin.
export const WALLET_OUT_DIRECTORY = `dist-wallet/v${VERSION}`;

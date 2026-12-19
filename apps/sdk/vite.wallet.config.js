// Vite build for the wallet pages (the table's wallet-site pages: `google-pay.html`, `apple-pay.html`, `paypal.html`), served from the wallet origin and never from the SDK origin.
// A separate build and output folder: no controller, card, React or loader code exists to be pulled into a page, and a sync of
// `dist/` cannot publish one.
import { resolve } from "node:path";

import { defineConfig } from "vite";

import { VERSION, WALLET_OUT_DIR, sdkDefines } from "./build-config.js";
import { pagesOf, WALLET_SITE } from "./headers/page-headers.js";

export default defineConfig(({ mode }) => ({
  root: "src/html",
  base: `/v${VERSION}/`,
  define: sdkDefines(mode),
  build: {
    outDir: resolve(import.meta.dirname, WALLET_OUT_DIR),
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: {
      input: Object.fromEntries(
        pagesOf(WALLET_SITE).map((page) => [
          page,
          resolve(import.meta.dirname, `src/html/${page}.html`),
        ]),
      ),
    },
  },
}));

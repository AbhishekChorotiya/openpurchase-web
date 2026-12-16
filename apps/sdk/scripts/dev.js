// Dev server: rebuilds openpurchase.js, the frames and the wallet pages on change, serving dist/ at /v<version>/ on port 9050 (SDK origin) and dist-wallet/ on port 9051 (wallet origin).
import { rmSync } from "node:fs";
import { resolve } from "node:path";

import { build, preview } from "vite";

import { sdkDefines } from "../build-config.js";
import { pageHeaders, SDK_SITE, WALLET_SITE } from "../headers/page-headers.js";

const mode = "development";

// Serves each page with its declared headers from the table, so a CSP violation shows up in the browser console while developing.
// `site` picks the pages this server owns: the SDK origin serves the frames, the wallet origin the vendor pages.
function pageHeadersPlugin(site) {
  const table = pageHeaders(sdkDefines(mode));
  return {
    name: "op:page-headers",
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const page = table[new URL(request.url, "http://x").pathname.split("/").pop()];
        if (page?.site === site) {
          for (const [name, value] of Object.entries(page.headers)) response.setHeader(name, value);
          // Pages are rebuilt on every change, so the table's cache lifetime would serve stale ones.
          response.setHeader("Cache-Control", "no-store");
        }
        next();
      });
    },
  };
}

// Start clean once: watch rebuilds and version bumps both leave old chunks that `pnpm size` would measure.
for (const dir of ["../dist", "../dist-wallet"])
  rmSync(resolve(import.meta.dirname, dir), { recursive: true, force: true });
// Frame rebuilds must not empty the folder, or `openpurchase.js` disappears until its own rebuild.
await build({
  configFile: "vite.frames.config.js",
  mode,
  build: { watch: {}, emptyOutDir: false },
});
await build({
  configFile: "vite.wallet.config.js",
  mode,
  build: { watch: {}, emptyOutDir: false },
});
await build({ configFile: "vite.loader.config.js", mode, build: { watch: {} } });
const walletOrigin = new URL(JSON.parse(sdkDefines(mode).__OP_WALLET_ORIGIN__));
// The wallet origin serves its own build folder; it is another site (127.0.0.1) so the browser treats it as cross-site.
const servers = [
  await preview({
    configFile: "vite.loader.config.js",
    mode,
    plugins: [pageHeadersPlugin(SDK_SITE)],
  }),
  await preview({
    configFile: "vite.wallet.config.js",
    mode,
    plugins: [pageHeadersPlugin(WALLET_SITE)],
    preview: { host: walletOrigin.hostname, port: Number(walletOrigin.port) },
  }),
];
for (const server of servers) server.printUrls();

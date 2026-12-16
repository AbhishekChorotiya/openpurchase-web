// Dev servers, each a unit of its own, as they are in a release (doc 19 §4): `sdk` rebuilds openpurchase.js and the frames and serves dist/ at /v<version>/ on the SDK origin (port 9050);
// `wallet` rebuilds the wallet pages and serves dist-wallet/ on the wallet origin (127.0.0.1:9051, another site; localhost:9051 in HTTPS mode). No argument runs both.
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { build, preview } from "vite";

import { sdkDefines } from "../build-config.js";
import { pageHeaders, SDK_SITE, WALLET_SITE } from "../headers/page-headers.js";

const mode = "development";
// HTTPS dev mode (`pnpm dev:https`): the same servers over TLS, from the cert and key the wrapper script points at.
const { OP_TLS_CERT_FILE, OP_TLS_KEY_FILE } = process.env;
const https =
  OP_TLS_CERT_FILE && OP_TLS_KEY_FILE
    ? { cert: readFileSync(OP_TLS_CERT_FILE), key: readFileSync(OP_TLS_KEY_FILE) }
    : undefined;
const units = process.argv[2] === undefined ? ["sdk", "wallet"] : [process.argv[2]];
if (!units.every((unit) => unit === "sdk" || unit === "wallet"))
  throw new Error("usage: node scripts/dev.js [sdk|wallet]");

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

const dev = {
  sdk: async () => {
    // Start clean once: watch rebuilds and version bumps both leave old chunks that `pnpm size` would measure.
    rmSync(resolve(import.meta.dirname, "../dist"), { recursive: true, force: true });
    // Frame rebuilds must not empty the folder, or `openpurchase.js` disappears until its own rebuild.
    await build({
      configFile: "vite.frames.config.js",
      mode,
      build: { watch: {}, emptyOutDir: false },
    });
    await build({ configFile: "vite.loader.config.js", mode, build: { watch: {} } });
    return {
      name: "SDK origin",
      origin: new URL(JSON.parse(sdkDefines(mode).__OP_SDK_ORIGIN__)),
      server: await preview({
        configFile: "vite.loader.config.js",
        mode,
        plugins: [pageHeadersPlugin(SDK_SITE)],
        preview: { https },
      }),
    };
  },
  wallet: async () => {
    rmSync(resolve(import.meta.dirname, "../dist-wallet"), { recursive: true, force: true });
    await build({ configFile: "vite.wallet.config.js", mode, build: { watch: {} } });
    const origin = new URL(JSON.parse(sdkDefines(mode).__OP_WALLET_ORIGIN__));
    return {
      name: "Wallet origin",
      origin,
      server: await preview({
        configFile: "vite.wallet.config.js",
        mode,
        plugins: [pageHeadersPlugin(WALLET_SITE)],
        preview: { host: origin.hostname, port: Number(origin.port), https },
      }),
    };
  },
};

// The wallet server starts last, so its page being up means both are (the e2e config waits on it).
for (const unit of units) {
  const { name, origin, server } = await dev[unit]();
  console.log(`${name}: ${origin.origin}`);
  server.printUrls();
}

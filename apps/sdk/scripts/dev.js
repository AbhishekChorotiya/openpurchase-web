// Dev server: rebuilds openpurchase.js, wallet-host.js and the frames on change, serving dist/ at /v<version>/, port 9050.
import { rmSync } from "node:fs";
import { resolve } from "node:path";

import { build, preview } from "vite";

import { sdkDefines } from "../build-config.js";

const mode = "development";

// The doc 09 §5 header for the frames, so a CSP violation shows up in the browser console while developing.
// Trusted Types are left out, and local http origins are added for the playground's mock backend.
function frameCsp() {
  const defines = sdkDefines(mode);
  const fontOrigins = JSON.parse(defines.__OP_FONT_ORIGINS__);
  const apiOrigins = new Set(Object.values(JSON.parse(defines.__OP_API_ORIGINS__)));
  const local = "http://localhost:* http://127.0.0.1:*";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    `font-src 'self' ${fontOrigins.join(" ")}`,
    "img-src 'self' data:",
    `connect-src ${[...apiOrigins, local].join(" ")}`,
    `frame-src https: ${local}`,
    `form-action https: ${local}`,
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

// Start clean once: watch rebuilds and version bumps both leave old chunks that `pnpm size` would measure.
rmSync(resolve(import.meta.dirname, "../dist"), { recursive: true, force: true });
// Frame rebuilds must not empty the folder, or `openpurchase.js` disappears until its own rebuild.
await build({
  configFile: "vite.frames.config.js",
  mode,
  build: { watch: {}, emptyOutDir: false },
});
await build({
  configFile: "vite.wallet-host.config.js",
  mode,
  build: { watch: {}, emptyOutDir: false },
});
await build({ configFile: "vite.loader.config.js", mode, build: { watch: {} } });
const server = await preview({
  configFile: "vite.loader.config.js",
  mode,
  preview: { headers: { "Content-Security-Policy": frameCsp() } },
});
server.printUrls();

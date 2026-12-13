// Vite build for the controller, element and overlay HTML frames, output into the SDK's version folder.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { OUT_DIR, VERSION, sdkDefines } from "./build-config.js";

const require = createRequire(import.meta.url);
const CATALOG_IMPORT = /^@openpurchase\/assets\/locales\/(en|ar)\.json$/;
const VIRTUAL_CATALOG = "\0op-catalog:";

// The catalogs are parsed at build time (`formatjs compile --ast`, which also rejects malformed ICU), so the
// frames ship no ICU parser: the parser import inside intl-messageformat is pointed at its no-parser entry.
function precompiledCatalogs() {
  const formatjs = resolve(import.meta.dirname, "node_modules/.bin/formatjs");
  return {
    name: "op-precompiled-catalogs",
    enforce: "pre",
    async resolveId(source, importer, options) {
      const catalog = CATALOG_IMPORT.exec(source);
      if (catalog) return `${VIRTUAL_CATALOG}${catalog[1]}`;
      if (source === "@formatjs/icu-messageformat-parser" && importer) {
        return this.resolve("@formatjs/icu-messageformat-parser/no-parser.js", importer, {
          ...options,
          skipSelf: true,
        });
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_CATALOG)) return null;
      const file = require.resolve(
        `@openpurchase/assets/locales/${id.slice(VIRTUAL_CATALOG.length)}.json`,
      );
      this.addWatchFile(file);
      const ast = execFileSync(formatjs, ["compile", file, "--ast", "--format", "simple"], {
        encoding: "utf8",
      });
      return `export default ${JSON.stringify(JSON.parse(ast))};`;
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: "src/html",
  base: `/v${VERSION}/`,
  define: sdkDefines(mode),
  // React and Tailwind are for the SDK-origin frames only; the loader build never sees them.
  plugins: [precompiledCatalogs(), react(), tailwindcss()],
  build: {
    outDir: resolve(import.meta.dirname, OUT_DIR),
    emptyOutDir: true,
    sourcemap: true,
    // One build for all three entries, so they share hashed chunks.
    rolldownOptions: {
      input: {
        controller: resolve(import.meta.dirname, "src/html/controller.html"),
        element: resolve(import.meta.dirname, "src/html/element.html"),
        overlay: resolve(import.meta.dirname, "src/html/overlay.html"),
      },
      output: {
        // React, React Aria and the shared visible-frame code (ui, i18n, a11y, the presentation applier) are for the element and overlay frames only; a stable name keeps the controller's size bucket honest.
        advancedChunks: {
          groups: [
            // Lazy chunks, named `ui-*` so the controller's size bucket leaves them out: the appearance compiler
            // with its tokenizer, and the Arabic catalog.
            { name: "ui-theme", test: /@csstools\/css-tokenizer|src\/shared\/theme\// },
            { name: "ui-locale-ar", test: /op-catalog:ar/ },
            {
              name: "ui",
              test: /node_modules\/(\.pnpm\/)?(react|react-dom|scheduler|react-aria-components|@react-aria|@react-stately|@react-types|@internationalized|tailwind-variants|tailwind-merge)|src\/shared\/((ui|i18n|a11y)\/|frame\/presentation-apply\.ts)/,
            },
          ],
        },
      },
    },
  },
}));

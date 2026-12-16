// Vite build for the controller, element, overlay, form and payment HTML frames, output into the SDK's version folder.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { parse } from "@formatjs/icu-messageformat-parser";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { OUT_DIR, VERSION, sdkDefines } from "./build-config.js";

const require = createRequire(import.meta.url);
const CATALOG_IMPORT = /^@openpurchase\/assets\/locales\/(en|ar)\.json$/;
const VIRTUAL_CATALOG = "\0op-catalog:";

// The catalogs are parsed at build time (the ICU parser throws on malformed ICU), keyed in sorted order, so the
// frames ship no ICU parser: the parser import inside intl-messageformat is pointed at its no-parser entry.
function precompiledCatalogs() {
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
      const messages = JSON.parse(readFileSync(file, "utf8"));
      const ast = Object.fromEntries(
        Object.keys(messages)
          .sort()
          .map((key) => [key, parse(messages[key])]),
      );
      return `export default ${JSON.stringify(ast)};`;
    },
  };
}

// The React Aria modules only the payment frame uses (tabs, disclosure, radio group, checkbox and what they pull in), matched by module path: the packages are consolidated (`react-aria`, `react-stately`, `react-aria-components`), so no `@react-aria/<name>` paths exist. Each part is listed, never a whole directory: `collections/Hidden` is also used by the text fields in `ui`, and claiming it would make `ui` import this chunk and leak it into the element, overlay and form frames.
const PAYMENT_ARIA = [
  /react-aria-components\/dist\/private\/(Tabs|Disclosure|RadioGroup|Checkbox|Collection|Heading|SharedElementTransition|SelectionIndicator)\./,
  /(react-aria|react-stately)\/dist\/private\/(tabs|disclosure|radio|checkbox|toggle|selection|list)\//,
  /(react-aria|react-stately)\/dist\/private\/collections\/(BaseCollection|Document|useCachedChildren|CollectionBuilder|getChildNodes|useCollection)\./,
  /react-aria\/dist\/private\/(utils\/(constants|keyboard|useEvent|isScrollable|getScrollParents|scrollIntoView|useDescription|useSlot|inertValue|animation|useUpdateLayoutEffect|shadowdom\/ShadowTreeWalker)|focus\/(virtualFocus|FocusScope|useHasTabbableChild)|visually-hidden\/|interactions\/useLongPress)/,
  /use-sync-external-store\//,
];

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
    // One build for all the entries, so they share hashed chunks.
    rolldownOptions: {
      input: {
        controller: resolve(import.meta.dirname, "src/html/controller.html"),
        element: resolve(import.meta.dirname, "src/html/element.html"),
        overlay: resolve(import.meta.dirname, "src/html/overlay.html"),
        form: resolve(import.meta.dirname, "src/html/form.html"),
        payment: resolve(import.meta.dirname, "src/html/payment.html"),
        express: resolve(import.meta.dirname, "src/html/express.html"),
      },
      output: {
        // React, React Aria and the shared visible-frame code (ui, i18n, a11y, the presentation applier) are for the visible frames only (element, overlay, form, payment); a stable name keeps the controller's size bucket honest.
        advancedChunks: {
          groups: [
            // Lazy chunks, named `ui-*` so the controller's size bucket leaves them out: the appearance compiler
            // with its tokenizer, and the Arabic catalog.
            { name: "ui-theme", test: /@csstools\/css-tokenizer|src\/shared\/theme\// },
            { name: "ui-locale-ar", test: /op-catalog:ar/ },
            // React Hook Form is for the form frame only, so the element and overlay graphs never reach it. It comes before `ui`, whose pattern also matches this package's name.
            {
              name: "form-rhf",
              test: /node_modules\/react-hook-form\/|\.pnpm\/react-hook-form@[^/]+\/node_modules\/react-hook-form\//,
              // React is imported by it but belongs to `ui`.
              includeDependenciesRecursively: false,
            },
            // The payment frame's React Aria widgets, ahead of `ui` (which also matches these packages) so the element, overlay and form frames never load them. Not recursive: what they import from `ui` stays there.
            {
              name: "payment-aria",
              test: new RegExp(PAYMENT_ARIA.map((pattern) => pattern.source).join("|")),
              includeDependenciesRecursively: false,
            },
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

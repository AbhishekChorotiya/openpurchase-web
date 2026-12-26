// Vite build for the SDK origin's HTML frames (controller, element, overlay, form, payment, express), output into the SDK's version folder.
// The page list is the table in headers/page-headers.js.
import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { sdkBuildConfig } from "./build-config.js";
import { pagesOf, SDK_SITE } from "./headers/page-headers.js";
import { OUT_DIRECTORY, VERSION } from "./out-directories.js";
import { precompiledCatalogs } from "./precompiled-catalogs.js";

// The React Aria modules only the payment frame uses (tabs, disclosure, radio group, checkbox and what they pull in), matched by module path: the packages are consolidated (`react-aria`, `react-stately`, `react-aria-components`), so no `@react-aria/<name>` paths exist. Each part is listed, never a whole directory: `collections/Hidden` is also used by the text fields in `ui`, and claiming it would make `ui` import this chunk and leak it into the element, overlay and form frames.
const PAYMENT_ARIA = [
  /react-aria-components\/dist\/private\/(Tabs|Disclosure|RadioGroup|Checkbox|Collection|Heading|SharedElementTransition|SelectionIndicator)\./,
  /(react-aria|react-stately)\/dist\/private\/(tabs|disclosure|radio|checkbox|toggle|selection|list)\//,
  /(react-aria|react-stately)\/dist\/private\/collections\/(BaseCollection|Document|useCachedChildren|CollectionBuilder|getChildNodes|useCollection)\./,
  /react-aria\/dist\/private\/(utils\/(constants|keyboard|useEvent|isScrollable|getScrollParents|scrollIntoView|useDescription|useSlot|inertValue|animation|useUpdateLayoutEffect|shadowdom\/ShadowTreeWalker)|focus\/(virtualFocus|FocusScope|useHasTabbableChild)|visually-hidden\/|interactions\/useLongPress)/,
  /use-sync-external-store\//,
];

export default defineConfig({
  root: "src/html",
  base: `/v${VERSION}/`,
  // React and Tailwind are for the SDK-origin frames only; the loader build never sees them.
  plugins: [sdkBuildConfig(), precompiledCatalogs(), react(), tailwindcss()],
  build: {
    outDir: resolve(import.meta.dirname, OUT_DIRECTORY),
    emptyOutDir: true,
    sourcemap: true,
    // One build for all the entries, so they share hashed chunks.
    rolldownOptions: {
      input: Object.fromEntries(
        pagesOf(SDK_SITE).map((page) => [
          page,
          resolve(import.meta.dirname, `src/html/${page}.html`),
        ]),
      ),
      output: {
        // React, React Aria and the shared visible-frame code (ui, i18n, a11y, the presentation applier) are for the visible frames only (element, overlay, form, payment): the controller's module graph must not reach them, whatever the chunks are called (check-chunks.js and check-sizes.js follow the graph).
        codeSplitting: {
          groups: [
            // Core's narrowing helpers, used by the controller and by `ui-theme` and `ui`. Those groups take what they import with
            // them, so without a chunk of its own this file lands in one of them and the controller loads that whole chunk.
            { name: "narrow", test: /packages\/core\/src\/lib\/narrow\.ts/ },
            // Lazy chunks of the visible frames: the appearance compiler with its tokenizer, and the Arabic catalog.
            { name: "ui-theme", test: /@csstools\/css-tokenizer|src\/shared\/theme\// },
            { name: "ui-locale-ar", test: /op-catalog:ar/ },
            // The payment frame's React Aria widgets, ahead of `ui` (which also matches these packages) so the element, overlay and form frames never load them. Not recursive: what they import from `ui` stays there.
            {
              name: "payment-aria",
              test: new RegExp(PAYMENT_ARIA.map((pattern) => pattern.source).join("|")),
              includeDependenciesRecursively: false,
            },
            {
              name: "ui",
              test: /node_modules\/(\.pnpm\/)?(react|react-dom|scheduler|react-aria-components|@react-aria|@react-stately|@react-types|@internationalized|tailwind-variants|tailwind-merge)|src\/shared\/((ui|i18n|a11y)\/|frame\/(presentation-apply|deferred)\.ts)/,
            },
          ],
        },
      },
    },
  },
});

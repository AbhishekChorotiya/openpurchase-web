// ESLint config for apps/sdk: shared rules plus the module-boundary checks between runtimes.
import { boundaries, createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  // Build output: Storybook's and the wallet pages' (the shared preset ignores `dist/` only).
  { ignores: ["storybook-static/", "dist-wallet/"] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      // Window message listeners check origin, source and schema in one place.
      "openpurchase/message-listener-requires-helper": [
        "error",
        { allowedFiles: ["src/shared/protocol/**"] },
      ],
      // Top-level navigation only after the loader's URL policy.
      "openpurchase/navigation-only-in-loader": [
        "error",
        { allowedFiles: ["src/loader/navigation/**"] },
      ],
    },
  },
  {
    // The express frame and the wallet pages hold no card, controller or engine code: core's engine and data layers stay out of
    // their bundles, so one pattern keeps both areas to the same core entries.
    files: ["src/express/**/*.ts", "src/wallet-page/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@openpurchase/core/{api,session,domain,forms,telemetry,ports}"],
              message: "The express frame and the wallet pages hold no engine code.",
            },
          ],
        },
      ],
    },
  },
  {
    // Each vendor runtime (Google Pay, Apple Pay) gets its window and its links from the page runtime and touches nothing else of the page.
    files: ["src/wallet-page/{google,apple}/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...[
          "parent",
          "top",
          "opener",
          "frames",
          "location",
          "history",
          "name",
          "localStorage",
          "sessionStorage",
          "indexedDB",
          "fetch",
          "XMLHttpRequest",
          "WebSocket",
        ].map((name) => ({
          name,
          message: "The vendor runtime reaches the page only through its window and its links.",
        })),
      ],
    },
  },
  // React components are PascalCase functions.
  ...reactConfig({ files: ["src/**/*.tsx"], reactHooks }),
  {
    // Storybook's story format and config use default exports.
    files: ["src/**/*.stories.tsx", ".storybook/**"],
    rules: { "no-restricted-syntax": "off" },
  },
  // `@openpurchase/core/*` and `zod` are package imports, allowed from every runtime.
  // The UI folders come before `shared` so they match first; only the visible frames may use them.
  // The controller's per-locale error text comes from `@openpurchase/assets` (a package import), so it needs no rule here.
  boundaries({
    rootPath: import.meta.dirname,
    elements: {
      // The composition root: the only code that may import the wallet area.
      loaderEntry: "src/loader/entry",
      // Everything the loader needs for wallets, behind one install function; it may use loader types, the loader never imports it.
      loaderWallets: "src/loader/wallets",
      loader: "src/loader",
      // The express frame (SDK origin, nests the wallet page) and the wallet pages (wallet origin, vendor code): neither imports the other or any frame runtime.
      express: "src/express",
      walletPage: "src/wallet-page",
      controller: "src/controller",
      element: "src/element",
      overlay: "src/overlay",
      form: "src/form",
      // The payment frame: imports both shared renderers.
      payment: "src/payment",
      // The loader ↔ controller link: its message schemas must stay out of the chunk the visible frames share.
      // Importers reach its modules directly (there is no barrel), so only the loader and the controller import them.
      hostLink: "src/shared/host-link",
      ui: "src/shared/ui",
      // The card inputs and their rules, shared by the card frame and the payment frame.
      cardInputs: "src/shared/card-inputs",
      // The address form renderer, shared by the form frame and the payment frame: the only place that imports react-hook-form.
      formRender: "src/shared/form-render",
      // The visible frames' shared runtime code (presentation, height); it comes before `shared` so it matches first.
      frame: "src/shared/frame",
      // The shipped locale list and the locale matcher (no imports), so the loader, the controller and the catalog code share one copy.
      locales: "src/shared/locales",
      // Imports only packages (no `shared`), so it can be loaded lazily on its own.
      theme: "src/shared/theme",
      i18n: "src/shared/i18n",
      a11y: "src/shared/a11y",
      shared: "src/shared",
    },
    rules: {
      loaderEntry: ["loader", "loaderWallets", "shared", "hostLink", "locales"],
      loaderWallets: ["loader", "shared", "hostLink", "locales"],
      loader: ["shared", "hostLink", "locales"],
      express: ["shared"],
      walletPage: ["shared"],
      controller: ["shared", "hostLink", "locales"],
      hostLink: ["shared"],
      element: ["shared", "cardInputs", "frame", "ui", "theme", "i18n", "a11y"],
      overlay: ["shared", "frame", "ui", "theme", "i18n", "a11y"],
      form: ["shared", "formRender", "frame", "ui", "theme", "i18n", "a11y"],
      payment: ["shared", "cardInputs", "formRender", "frame", "ui", "theme", "i18n", "a11y"],
      cardInputs: ["shared", "frame", "ui", "theme", "i18n", "a11y"],
      formRender: ["shared", "frame", "ui", "theme", "i18n", "a11y"],
      frame: ["shared", "theme", "i18n"],
      ui: ["shared", "i18n", "a11y"],
      theme: [],
      locales: [],
      i18n: ["locales"],
      a11y: [],
      shared: ["locales"],
    },
  }),
];

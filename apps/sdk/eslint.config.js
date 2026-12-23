// ESLint config for apps/sdk: shared rules plus the module-boundary checks between runtimes.
import { allowDefaultExport, boundaries, createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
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
    // The loader runs on the merchant's page, and the express frame and the wallet pages hold no card, controller or engine
    // code: they take core's public types and pure helpers only, so its engine and data layers stay out of their bundles.
    files: ["src/{loader,express,wallet-page}/**/*.{ts,tsx}"],
    rules: { "openpurchase/core-entries": ["error", { entries: ["lib", "public"] }] },
  },
  {
    // Each vendor runtime (one folder per wallet page) gets its window and its links from the page runtime and touches nothing else of the page.
    files: ["src/wallet-page/*/**/*.ts"],
    // `checkGlobalObject` sees `window.x` and `self.x` only where ESLint knows the two names.
    languageOptions: { globals: { window: "readonly", self: "readonly" } },
    rules: {
      "no-restricted-globals": [
        "error",
        {
          // `self.location` and `globalThis.fetch` are the same globals.
          checkGlobalObject: true,
          globals: [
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
        },
      ],
    },
  },
  // Hooks rules on .ts and .tsx; React components are PascalCase functions in .tsx.
  ...reactConfig({
    files: ["src/**/*.{ts,tsx}"],
    namingFiles: ["src/**/*.tsx"],
    reactHooks,
  }),
  {
    // Storybook's story format and config use default exports.
    files: ["src/**/*.stories.tsx", ".storybook/**"],
    rules: allowDefaultExport,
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
      // The form model and field renderer, shared by the form frame and the payment frame.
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
      // Declaration files for build-time defines and frame names; nothing imports them.
      ambient: "src/ambient",
      // The HTML pages and the test that reads them.
      html: "src/html",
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
      ambient: [],
      html: [],
    },
  }),
];

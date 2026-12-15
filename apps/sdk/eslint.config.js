// ESLint config for apps/sdk: shared rules plus the module-boundary checks between runtimes.
import { boundaries, createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  // Storybook's build output.
  { ignores: ["storybook-static/"] },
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
    // The wallet host shares the merchant page's realm: it gets the page only through the shadow root it is given, and the
    // session only through its links. Core's engine and the data layers stay out of its bundle.
    files: ["src/wallet-host/**/*.ts"],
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
          message: "The wallet host reaches the page only through its container and its links.",
        })),
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@openpurchase/core/{api,session,domain,forms,telemetry,ports}"],
              message: "The wallet host bundle holds no engine code.",
            },
          ],
        },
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
      // The wallet host build (`wallet-host.js`): runs on the merchant page, apart from the loader and every frame.
      walletHost: "src/wallet-host",
      controller: "src/controller",
      element: "src/element",
      overlay: "src/overlay",
      form: "src/form",
      // The payment frame: imports both shared renderers.
      payment: "src/payment",
      // The loader ↔ controller link: its message schemas must stay out of the chunk the visible frames share.
      // Importers reach `links.ts` directly (there is no barrel), so only the loader and the controller import it.
      hostLink: "src/shared/host-link",
      ui: "src/shared/ui",
      // The card secure inputs and their rules, shared by the card frame and the payment frame.
      secureFields: "src/shared/secure-fields",
      // The address form renderer, shared by the form frame and the payment frame: the only place that imports react-hook-form.
      formRender: "src/shared/form-render",
      // The visible frames' shared runtime code (presentation, height); it comes before `shared` so it matches first.
      frame: "src/shared/frame",
      // Constants only (the shipped locale list), so the loader and the catalog code share one copy.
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
      walletHost: ["shared"],
      controller: ["shared", "hostLink"],
      hostLink: ["shared"],
      element: ["shared", "secureFields", "frame", "ui", "theme", "i18n", "a11y"],
      overlay: ["shared", "frame", "ui", "theme", "i18n", "a11y"],
      form: ["shared", "formRender", "frame", "ui", "theme", "i18n", "a11y"],
      payment: ["shared", "secureFields", "formRender", "frame", "ui", "theme", "i18n", "a11y"],
      secureFields: ["shared", "frame", "ui", "theme", "i18n", "a11y"],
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

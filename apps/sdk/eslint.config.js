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
      loader: "src/loader",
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
      loader: ["shared", "hostLink", "locales"],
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

// ESLint config for apps/sdk: shared rules plus the module-boundary checks between runtimes.
import { boundaries, createConfig } from "@repo/eslint-config";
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
        { allowedFiles: ["src/loader/navigation/**", "src/overlay/**/popup*"] },
      ],
    },
  },
  {
    files: ["src/**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // React components are PascalCase functions.
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "default", format: ["camelCase"], leadingUnderscore: "forbid" },
        { selector: "import", format: null },
        { selector: "typeLike", format: ["PascalCase"] },
        { selector: "function", format: ["camelCase", "PascalCase"] },
        {
          selector: "variable",
          modifiers: ["const"],
          format: ["camelCase", "PascalCase", "UPPER_CASE"],
        },
        {
          selector: "variable",
          types: ["boolean"],
          format: ["PascalCase"],
          prefix: ["is", "has", "can", "should", "did", "will"],
        },
        { selector: ["objectLiteralProperty", "typeProperty"], format: null },
      ],
    },
  },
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
      ui: "src/shared/ui",
      // Imports only packages (no `shared`), so it can be loaded lazily on its own.
      theme: "src/shared/theme",
      i18n: "src/shared/i18n",
      a11y: "src/shared/a11y",
      shared: "src/shared",
    },
    rules: {
      loader: ["shared"],
      controller: ["shared"],
      element: ["shared", "ui", "theme", "i18n", "a11y"],
      overlay: ["shared", "ui", "theme", "i18n", "a11y"],
      ui: ["shared", "i18n", "a11y"],
      theme: [],
      i18n: [],
      a11y: [],
      shared: [],
    },
    policies: [
      // The link factories carry the host message schemas, so they stay out of the shared barrel (and its chunk); the barrel re-exports only their types.
      {
        from: { element: { type: ["loader", "controller"] } },
        allow: { to: { element: { type: "shared", fileInternalPath: "protocol/host-links.ts" } } },
      },
      // The catalog-list sync test compares i18n's list with the loader's; nothing else may cross.
      {
        from: { element: { type: "i18n", fileInternalPath: "resolve.test.ts" } },
        allow: { to: { element: { type: "shared", fileInternalPath: "protocol/locale.ts" } } },
      },
    ],
  }),
];

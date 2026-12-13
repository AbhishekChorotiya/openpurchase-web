// ESLint config for @openpurchase/react: shared rules, React hooks rules and the SSR-safety bans (doc 27 §8).
import { createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

const ssrGlobals = ["window", "document", "navigator", "location"].map((name) => ({
  name,
  message: "Bindings render on the server too: use a ref'd element, not a global (doc 27 §8).",
}));

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  // React components are PascalCase functions.
  ...reactConfig({ files: ["src/**/*.{ts,tsx}"], reactHooks }),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": ["error", ...ssrGlobals],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react-dom", "react-dom/*"],
              message: "The bindings never import react-dom (it is not a peer dependency).",
            },
          ],
        },
      ],
    },
  },
  {
    // Tests and fakes may read globals to assert on them, and use `react-dom` for hydration.
    files: ["src/**/*.test.{ts,tsx}", "src/test-utils/**"],
    rules: { "no-restricted-globals": "off", "no-restricted-imports": "off" },
  },
  {
    // The type test's subject is the package entry itself.
    files: ["src/types.test-d.ts"],
    rules: { "openpurchase/no-relative-index-import": "off" },
  },
];

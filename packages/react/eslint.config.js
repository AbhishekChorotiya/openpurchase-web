// ESLint config for @openpurchase/react: shared rules, React hooks rules and the SSR-safety bans (doc 27 §8).
import { createConfig, reactConfig, ssrSafe } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  // React components are PascalCase functions.
  ...reactConfig({ files: ["src/**/*.{ts,tsx}"], reactHooks }),
  ssrSafe({ files: ["src/**/*.{ts,tsx}"] }),
];

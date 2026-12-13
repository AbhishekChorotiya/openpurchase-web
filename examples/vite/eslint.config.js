// ESLint config for the Vite example: shared rules plus React hooks rules.
import { createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  // Hooks rules on .ts and .tsx; React components are PascalCase functions in .tsx.
  ...reactConfig({
    files: ["src/**/*.{ts,tsx}"],
    namingFiles: ["src/**/*.tsx"],
    reactHooks,
  }),
];

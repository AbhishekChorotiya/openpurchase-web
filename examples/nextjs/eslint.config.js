// ESLint config for the Next.js example.
import { allowDefaultExport, createConfig, reactConfig } from "@repo/eslint-config";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  // Next.js writes this file.
  { ignores: ["next-env.d.ts"] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  // React components are PascalCase functions.
  ...reactConfig({ files: ["**/*.{ts,tsx}"], namingFiles: ["**/*.tsx"], reactHooks }),
  {
    // Next.js requires default exports from these files.
    files: ["app/**/page.tsx", "app/**/layout.tsx"],
    rules: allowDefaultExport,
  },
];

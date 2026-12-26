// Lints root-level config files; each package under apps/, packages/ and examples/ has its own eslint.config.js.
// `.claude/` is not part of the repo (git ignores its workflows): what a person keeps there is not ours to lint.
import { createConfig } from "@repo/eslint-config";

export default [
  { ignores: ["apps/**", "packages/**", "examples/**", "docs/**", "core/**", ".claude/**"] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
];

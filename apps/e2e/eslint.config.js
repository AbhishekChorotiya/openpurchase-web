// ESLint config for the E2E suite.
import { createConfig } from "@repo/eslint-config";

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // A fixed wait passes on a fast machine and fails, or proves nothing, on a slow one: await what proves the point.
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "waitForTimeout",
          message:
            "Await an event or a marker sent after the one that must not have happened, never a fixed time.",
        },
      ],
    },
  },
];

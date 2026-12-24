// Vitest config for @openpurchase/react: Node by default; component tests opt into jsdom per file.
import { testDefaults } from "@repo/vite-config";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const productionTests = "src/**/*.production.test.tsx";

export default defineConfig({
  plugins: [react()],
  test: {
    ...testDefaults,
    projects: [
      {
        extends: true,
        test: {
          name: "default",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: [productionTests, "**/node_modules/**"],
          setupFiles: ["src/cleanup.fixtures.ts"],
          typecheck: {
            enabled: true,
            include: ["src/**/*.test-d.ts"],
            tsconfig: "./tsconfig.json",
          },
        },
      },
      {
        // React picks its production build from NODE_ENV when it loads.
        extends: true,
        // JSX must compile for the production runtime too (no `jsxDEV`).
        oxc: { jsx: { development: false } },
        test: { name: "production", include: [productionTests], env: { NODE_ENV: "production" } },
      },
    ],
  },
});

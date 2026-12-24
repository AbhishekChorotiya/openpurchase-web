// Vitest config for apps/sdk: tests run in plain Node; React component tests opt into jsdom per file.
import { testDefaults } from "@repo/vite-config";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { sdkDefines } from "./build-config.js";

// Most code under test is DOM-free, and `MessageChannel` is a Node global.
// Component tests add a `// @vitest-environment jsdom` docblock.
export default defineConfig({
  define: sdkDefines("development"),
  plugins: [react()],
  test: testDefaults,
});

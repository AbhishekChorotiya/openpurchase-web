// Vitest config for apps/sdk: tests run in plain Node; React component tests opt into jsdom per file.
import { testDefaults } from "@repo/vite-config";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { sdkBuildConfig } from "./build-config.js";
import { precompiledCatalogs } from "./precompiled-catalogs.js";

// Most code under test is DOM-free, and `MessageChannel` is a Node global.
// Component tests add a `// @vitest-environment jsdom` docblock.
export default defineConfig({
  plugins: [sdkBuildConfig(), precompiledCatalogs(), react()],
  test: testDefaults,
});

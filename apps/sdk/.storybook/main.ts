// Storybook config: React + Vite, with the a11y addon, for the SDK's shared UI components.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { StorybookConfig } from "@storybook/react-vite";

import { precompiledCatalogs } from "../precompiled-catalogs.js";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../src/**/*.stories.tsx"],
  addons: ["@storybook/addon-a11y"],
  // apps/sdk has no vite.config.js (the builds use their own configs), so Storybook gets the plugins here.
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [...(viteConfig.plugins ?? []), precompiledCatalogs(), react(), tailwindcss()],
  }),
};

export default config;

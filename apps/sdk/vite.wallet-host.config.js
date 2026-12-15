// Vite build for wallet-host.js: one ES module the loader imports from the SDK origin when an express checkout element mounts.
// Built apart from the frames (no HTML entry, no shared chunks, no React) and from the loader (an IIFE).
import { defineConfig } from "vite";

import { OUT_DIR } from "./build-config.js";

export default defineConfig({
  build: {
    outDir: OUT_DIR,
    // The frames build runs first and empties the folder.
    emptyOutDir: false,
    sourcemap: true,
    lib: { entry: "src/wallet-host/main.ts", formats: ["es"], fileName: () => "wallet-host.js" },
  },
});

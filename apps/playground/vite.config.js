// Vite config for the playground's browser code; server/server.ts serves it together with the merchant API.
import { defineConfig } from "vite";

import jsPkg from "@openpurchase/js/package.json" with { type: "json" };

export default defineConfig({
  define: {
    "import.meta.env.VITE_OP_SDK_ORIGIN": JSON.stringify(
      process.env.OP_SDK_ORIGIN ?? "http://localhost:9050",
    ),
    // The local SDK build serves dist/v<version>/; same source as apps/sdk/out-directories.js.
    "import.meta.env.VITE_OP_SDK_VERSION": JSON.stringify(jsPkg.version),
  },
});

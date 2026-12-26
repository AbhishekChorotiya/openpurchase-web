// Vite build for openpurchase.js, built apart from the frames so frame chunking never touches it.
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { minify } from "terser";
import { defineConfig } from "vite";

import { sdkBuildConfig } from "./build-config.js";
import { OUT_DIRECTORY } from "./out-directories.js";

// Terser makes openpurchase.js smaller than Vite's default (oxc) minifier. It runs on the written file:
// Vite's `minify: "terser"` runs before Rolldown finishes the chunk and gives a larger bundle.
// Safe options only; the bundle is one IIFE, so its top-level names are private.
function minifyWrittenLoader() {
  return {
    name: "op:minify-written-loader",
    async writeBundle(options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const file = join(options.dir, chunk.fileName);
        const code = (await readFile(file, "utf8")).replace(/\n\/\/# sourceMappingURL=.*\s*$/, "");
        const result = await minify(code, {
          ecma: 2020,
          toplevel: true,
          compress: { passes: 3 },
          sourceMap: {
            content: await readFile(`${file}.map`, "utf8"),
            url: `${basename(file)}.map`,
            includeSources: true,
          },
        });
        await writeFile(file, result.code);
        await writeFile(`${file}.map`, result.map);
      }
    },
  };
}

export default defineConfig(({ isPreview }) => ({
  // The preview server is the local SDK origin (scripts/dev.js sets its port from `OP_SDK_ORIGIN`); it serves every version folder in dist/.
  preview: { strictPort: true, cors: true },
  plugins: [sdkBuildConfig(), minifyWrittenLoader()],
  build: {
    outDir: isPreview ? "dist" : OUT_DIRECTORY,
    // The frames build runs first and empties the folder.
    emptyOutDir: false,
    sourcemap: true,
    minify: false,
    lib: {
      entry: "src/loader/entry/main.ts",
      name: "OpenPurchaseLoader",
      formats: ["iife"],
      fileName: () => "openpurchase.js",
    },
  },
}));

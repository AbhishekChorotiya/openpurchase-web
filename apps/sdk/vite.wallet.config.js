// Vite build for the wallet pages (the table's wallet-site pages: `google-pay.html`, `apple-pay.html`, `paypal.html`), served from the wallet origin and never from the SDK origin.
// A separate build and output folder: no controller, card, React or loader code exists to be pulled into a page, and a sync of
// `dist/` cannot publish one.
import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { minify } from "terser";

import { defineConfig } from "vite";

import { sdkBuildConfig } from "./build-config.js";
import { pagesOf, WALLET_SITE } from "./headers/page-headers.js";
import { VERSION, WALLET_OUT_DIRECTORY } from "./out-directories.js";

// Terser on the written chunks, as for the loader: smaller than the default (oxc) minifier. The chunks are modules, so exports keep their names.
function minifyWrittenChunks() {
  return {
    name: "op:minify-written-chunks",
    async writeBundle(options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const file = join(options.dir, chunk.fileName);
        const code = (await readFile(file, "utf8")).replace(/\n\/\/# sourceMappingURL=.*\s*$/, "");
        const result = await minify(code, {
          ecma: 2020,
          module: true,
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

export default defineConfig({
  root: "src/html",
  base: `/v${VERSION}/`,
  plugins: [sdkBuildConfig(), minifyWrittenChunks()],
  build: {
    outDir: resolve(import.meta.dirname, WALLET_OUT_DIRECTORY),
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: {
      input: Object.fromEntries(
        pagesOf(WALLET_SITE).map((page) => [
          page,
          resolve(import.meta.dirname, `src/html/${page}.html`),
        ]),
      ),
    },
  },
});

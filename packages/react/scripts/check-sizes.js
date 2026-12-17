// Build check: the package's ES module files bundled into one buffer, brotli q11, against `sizeBudgetKb` in
// package.json. Merchants ship the package bundled, so separately compressed files would overstate it (each pays
// its own compression overhead). Run after `build`; sizes are in kB of 1000 bytes.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const { sizeBudgetKb } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const files = readdirSync(dist)
  .filter((name) => name.endsWith(".js"))
  .sort();
if (files.length === 0) {
  console.error("check-sizes: no files in dist; run the build first");
  process.exit(1);
}

const bundled = Buffer.concat(files.map((name) => readFileSync(join(dist, name))));
const size =
  brotliCompressSync(bundled, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: bundled.length,
    },
  }).length / 1000;

console.log(
  `check-sizes: @openpurchase/react ${size.toFixed(2)} kB of ${sizeBudgetKb} kB (${files.length} files, bundled, brotli)`,
);
if (size > sizeBudgetKb) process.exit(1);

// Build check: the brotli size of each frame page's JavaScript graph against its budget.
// Usage: node scripts/check-sizes.js [dist-dir [package-json [wallet-dist-dir]]] (default: every dist/v* and dist-wallet/v*, and this app's package.json).
// A page's size is the brotli q11 total of every script it loads, lazy chunks included (see frame-graph.js), in kB
// of 1000 bytes. Budgets come from `frameBudgets` (SDK origin pages) and `walletBudgets` (wallet pages) in package.json.
// Stylesheets are reported, not budgeted.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

import { frameGraph } from "./frame-graph.js";

const brotliSize = (bytes) =>
  brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  }).length;

const kb = (bytes) => (bytes / 1000).toFixed(2);

const versionDirs = (root) =>
  readdirSync(root)
    .filter((name) => name.startsWith("v"))
    .map((name) => join(root, name));
const dirs = process.argv[2] ? [resolve(process.argv[2])] : versionDirs(resolve("dist"));
const walletDirs = process.argv[2]
  ? process.argv.slice(4, 5).map((dir) => resolve(dir))
  : versionDirs(resolve("dist-wallet"));
const { frameBudgets, walletBudgets } = JSON.parse(
  readFileSync(process.argv[3] ?? join(import.meta.dirname, "..", "package.json"), "utf8"),
);

// Brotli size by file name for the files of one page, split into scripts and stylesheets.
function measure(dir, page) {
  const files = frameGraph(dir, page);
  const sizes = new Map(Array.from(files, ([name, bytes]) => [name, brotliSize(bytes)]));
  const sum = (extension) =>
    Array.from(sizes)
      .filter(([name]) => name.endsWith(extension))
      .reduce((total, [, size]) => total + size, 0);
  return { sizes, js: sum(".js"), css: sum(".css") };
}

const failures = [];

// Measures every budgeted page of one version folder and records the ones over budget.
function checkBudgets(dir, budgets) {
  const pages = {};
  for (const [frame, limit] of Object.entries(budgets)) {
    pages[frame] = measure(dir, `${frame}.html`);
    const { js, css } = pages[frame];
    console.log(
      `check-sizes: ${frame} ${kb(js)} kB of ${limit} kB (stylesheets ${kb(css)} kB, not counted)`,
    );
    if (js > limit * 1000) failures.push(`${frame}: ${kb(js)} kB is over ${limit} kB`);
  }
  return pages;
}

for (const dir of walletDirs) checkBudgets(dir, walletBudgets);
for (const dir of dirs) {
  const pages = checkBudgets(dir, frameBudgets);
  // What a visitor who already has the card element's files still downloads for the form and payment frames.
  const { element } = pages;
  for (const frame of ["form", "payment"]) {
    if (!element || !pages[frame]) continue;
    const incremental = Array.from(pages[frame].sizes)
      .filter(([name]) => name.endsWith(".js") && !element.sizes.has(name))
      .reduce((total, [, size]) => total + size, 0);
    console.log(
      `check-sizes: ${frame} frame beyond the element frame's files ${kb(incremental)} kB`,
    );
  }
}

if (failures.length > 0) {
  console.error(`check-sizes: over budget:\n${failures.join("\n")}`);
  process.exit(1);
}

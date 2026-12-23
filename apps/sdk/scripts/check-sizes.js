// Build check: the brotli size of each frame page's JavaScript graph against its budget, and of every page and the
// loader against `size-baseline.json` beside package.json (doc 15 §3).
// Usage: node scripts/check-sizes.js [--update] [dist-dir [wallet-dist-dir [package-json]]] (default: every dist/v* and
// dist-wallet/v*, and this app's package.json). `--update` rewrites the baseline from what was built.
// A page's size is the brotli q11 total of every script it loads, lazy chunks included (see frame-graph.js), in kB
// of 1000 bytes. Budgets come from `frameBudgets` (SDK origin pages) and `walletBudgets` (wallet pages) in package.json.
// The loader's hard limit is size-limit's. Stylesheets are reported, not budgeted.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { brotliSize, checkBaseline, kb } from "../../../scripts/size-baseline.js";
import { distFolders } from "./dist-dirs.js";
import { frameGraph } from "./frame-graph.js";

const update = process.argv.includes("--update");
const args = process.argv.slice(2).filter((arg) => arg !== "--update");
const { directories, walletDirectories } = distFolders(args);
const manifest = args[2] ?? join(import.meta.dirname, "..", "package.json");
const { frameBudgets, walletBudgets } = JSON.parse(readFileSync(manifest, "utf8"));

// Brotli size by file name for the files of one page, split into scripts and stylesheets.
function measure(directory, page) {
  const files = frameGraph(directory, page);
  const sizes = new Map(Array.from(files, ([name, bytes]) => [name, brotliSize(bytes)]));
  const sum = (extension) =>
    Array.from(sizes)
      .filter(([name]) => name.endsWith(extension))
      .reduce((total, [, size]) => total + size, 0);
  return { sizes, js: sum(".js"), css: sum(".css") };
}

const failures = [];
// [artifact, brotli bytes] of everything measured, for the baseline.
const sizes = [];

// Measures every budgeted page of one version folder and records the ones over budget.
function checkBudgets(directory, budgets) {
  const pages = {};
  for (const [frame, limit] of Object.entries(budgets)) {
    pages[frame] = measure(directory, `${frame}.html`);
    const { js, css } = pages[frame];
    sizes.push([frame, js]);
    console.log(
      `check-sizes: ${frame} ${kb(js)} kB of ${limit} kB (stylesheets ${kb(css)} kB, not counted)`,
    );
    if (js > limit * 1000) failures.push(`${frame}: ${kb(js)} kB is over ${limit} kB`);
  }
  return pages;
}

for (const directory of walletDirectories) checkBudgets(directory, walletBudgets);
for (const directory of directories) {
  sizes.push(["loader", brotliSize(readFileSync(join(directory, "openpurchase.js")))]);
  const pages = checkBudgets(directory, frameBudgets);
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

// No build folder means no measurement: a page with a budget must not pass by being absent.
const measured = new Set(sizes.map(([name]) => name));
for (const name of ["loader", ...Object.keys({ ...frameBudgets, ...walletBudgets })])
  if (!measured.has(name)) failures.push(`${name}: measured nothing`);

checkBaseline({ sizes, file: join(dirname(manifest), "size-baseline.json"), failures, update });

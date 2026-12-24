// Build check for a published package: its ES module files bundled into one buffer, brotli q11, against the
// committed `size-baseline.json` and, when package.json has one, the hard `sizeBudgetKb` (doc 15 §3).
// Merchants ship the package bundled, so separately compressed files would overstate it (each pays its own
// compression overhead). Run in the package's folder after `build`; `--update` rewrites the baseline.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { brotliSize, checkBaseline, kb } from "./size-baseline.js";

const { name, sizeBudgetKb } = JSON.parse(readFileSync("package.json", "utf8"));

const files = readdirSync("dist", { recursive: true })
  .filter((file) => file.endsWith(".js"))
  .sort();
const bytes = brotliSize(Buffer.concat(files.map((file) => readFileSync(join("dist", file)))));

const failures = [];
if (sizeBudgetKb !== undefined && bytes > sizeBudgetKb * 1000)
  failures.push(`${name}: ${kb(bytes)} kB is over ${sizeBudgetKb} kB`);

console.log(`check-sizes: ${name} is ${files.length} file(s), bundled, brotli`);
if (sizeBudgetKb !== undefined) console.log(`check-sizes: ${name} hard limit ${sizeBudgetKb} kB`);

checkBaseline({
  sizes: [[name, bytes]],
  file: "size-baseline.json",
  failures,
  update: process.argv.includes("--update"),
});

// The size baseline, shared by apps/sdk's check-sizes.js and check-library-size.js (doc 15 §3). Each package
// commits `size-baseline.json` (artifact name to brotli bytes) beside its package.json, so growth is a reviewed diff.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";

// An artifact may grow this far over its baseline; anything more fails until the baseline is rewritten.
const GROWTH_PERCENT = 10;

/** The brotli q11 size in bytes; 0 for no input, so an empty artifact reads as not measured. */
export const brotliSize = (bytes) =>
  bytes.length === 0
    ? 0
    : brotliCompressSync(bytes, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      }).length;

/** Bytes as kB of 1000 bytes, two decimals. */
export const kb = (bytes) => (bytes / 1000).toFixed(2);

const signed = (value, text) => `${value < 0 ? "-" : "+"}${text}`;

function delta(bytes, before) {
  if (before === undefined) return "no baseline";
  const change = bytes - before;
  const percent = Math.abs((change / before) * 100).toFixed(1);
  return `baseline ${kb(before)} kB, ${signed(change, kb(Math.abs(change)))} kB (${signed(change, percent)}%)`;
}

/**
 * Prints every artifact's delta, then exits with 1 on any failure. With `update`, rewrites the baseline file
 * from `sizes` instead of comparing with it, unless the caller already found a failure.
 * @param {{ sizes: [string, number][], file: string, failures: string[], update: boolean }} run `sizes` are
 *   [artifact, brotli bytes] pairs; `failures` are the caller's own (hard limits, missing artifacts)
 */
export function checkBaseline({ sizes, file, failures, update }) {
  const baseline = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const problems = [...failures];
  for (const [name, bytes] of sizes) {
    const before = baseline[name];
    console.log(`check-sizes: ${name} ${kb(bytes)} kB, ${delta(bytes, before)}`);
    if (bytes === 0) problems.push(`${name}: measured nothing`);
    if (update) continue;
    if (before === undefined) problems.push(`${name}: no baseline`);
    else if (bytes * 100 > before * (100 + GROWTH_PERCENT))
      problems.push(
        `${name}: ${kb(bytes)} kB is more than ${GROWTH_PERCENT}% over its baseline of ${kb(before)} kB`,
      );
  }
  if (!update) {
    const measured = new Set(sizes.map(([name]) => name));
    for (const name of Object.keys(baseline))
      if (!measured.has(name)) problems.push(`${name}: in the baseline, but measured nothing`);
  }
  if (problems.length > 0) {
    console.error(`check-sizes: failed:\n${problems.join("\n")}`);
    console.error("check-sizes: if the growth is intended, run `pnpm size:update` and commit it");
    process.exit(1);
  }
  if (update) writeFileSync(file, `${JSON.stringify(Object.fromEntries(sizes), null, 2)}\n`);
}

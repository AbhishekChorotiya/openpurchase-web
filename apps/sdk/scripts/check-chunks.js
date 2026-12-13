// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them.
// Usage: node scripts/check-chunks.js [dist-dir] (default: every dist/v*). Run after `build`, from `pnpm size`.
// Only shared-*, element-*, overlay-* and ui-* chunks are scanned: the loader and controller carry these strings by design.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const CHUNKS = /^(shared|element|overlay|ui)-.*\.js$/;
// Message types of the forms RPC, and keys of the forms catalog (en.forms.json); none may reach a frame runtime.
const SENTINELS = [
  "form.schema",
  "form.validate",
  "billing.address.first_name",
  "billing.address.line1",
  "shipping.address.zip",
];

const root = resolve(process.argv[2] ?? "dist");
const dirs = process.argv[2]
  ? [root]
  : readdirSync(root)
      .filter((name) => name.startsWith("v"))
      .map((name) => join(root, name));

const hits = [];
let scanned = 0;
for (const dir of dirs) {
  const assets = join(dir, "assets");
  for (const name of readdirSync(assets).filter((n) => CHUNKS.test(n))) {
    scanned += 1;
    const text = readFileSync(join(assets, name), "utf8");
    for (const sentinel of SENTINELS)
      if (text.includes(sentinel)) hits.push(`${name}: ${sentinel}`);
  }
}

if (scanned === 0) {
  console.error("check-chunks: no shared/element/overlay/ui chunks found; run the build first");
  process.exit(1);
}
if (hits.length > 0) {
  console.error(
    `check-chunks: forms code or catalog found outside the controller:\n${hits.join("\n")}`,
  );
  process.exit(1);
}
console.log(`check-chunks: ${scanned} chunks clean`);

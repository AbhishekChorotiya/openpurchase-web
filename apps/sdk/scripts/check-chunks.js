// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them.
// Usage: node scripts/check-chunks.js [dist-dir] (default: every dist/v*). Run after `build`, from `pnpm size`.
// Every chunk except controller-* is scanned: shared chunks are named after one of their modules, so their names cannot be
// listed. The loader (not in assets/) and the controller carry these strings by design.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const isScanned = (name) => name.endsWith(".js") && !name.startsWith("controller-");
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
  for (const name of readdirSync(assets).filter(isScanned)) {
    scanned += 1;
    const text = readFileSync(join(assets, name), "utf8");
    for (const sentinel of SENTINELS)
      if (text.includes(sentinel)) hits.push(`${name}: ${sentinel}`);
  }
}

if (scanned === 0) {
  console.error("check-chunks: no non-controller chunks found; run the build first");
  process.exit(1);
}
if (hits.length > 0) {
  console.error(
    `check-chunks: forms code or catalog found outside the controller:\n${hits.join("\n")}`,
  );
  process.exit(1);
}
console.log(`check-chunks: ${scanned} chunks clean`);

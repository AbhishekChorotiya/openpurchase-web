// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them.
// Usage: node scripts/check-chunks.js [dist-dir] (default: every dist/v*). Run after `build`, from `pnpm size`.
// The scan follows the module graph: every script and preload an element or overlay page names, then the chunks those
// import (statically or lazily). Chunk names play no part; the loader (not in assets/) and the controller carry these
// strings by design and are not reachable from a frame page.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const FRAME_PAGES = ["element.html", "overlay.html"];
const PAGE_ASSET = /(?:src|href)="[^"]*\/assets\/([^"/]+\.js)"/g;
const CHUNK_IMPORT = /(?:from|import)\s*\(?\s*["']\.\/([^"'/]+\.js)["']/g;

const matches = (text, pattern) => Array.from(text.matchAll(pattern), (match) => match[1]);

function reachableChunks(dir) {
  const assets = join(dir, "assets");
  const pending = FRAME_PAGES.flatMap((page) =>
    matches(readFileSync(join(dir, page), "utf8"), PAGE_ASSET),
  );
  const chunks = new Map();
  for (const name of pending) {
    if (chunks.has(name)) continue;
    const text = readFileSync(join(assets, name), "utf8");
    chunks.set(name, text);
    pending.push(...matches(text, CHUNK_IMPORT));
  }
  return chunks;
}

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
  for (const [name, text] of reachableChunks(dir)) {
    scanned += 1;
    for (const sentinel of SENTINELS)
      if (text.includes(sentinel)) hits.push(`${name}: ${sentinel}`);
  }
}

if (scanned === 0) {
  console.error("check-chunks: no frame chunks found; run the build first");
  process.exit(1);
}
if (hits.length > 0) {
  console.error(
    `check-chunks: forms code or catalog found outside the controller:\n${hits.join("\n")}`,
  );
  process.exit(1);
}
console.log(`check-chunks: ${scanned} chunks clean`);

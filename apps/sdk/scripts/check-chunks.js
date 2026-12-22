// Build check: code stays in its place. The headless forms code and catalog live in the controller only, so the frame runtimes must not carry
// them; the form frame's messages stay out of the card and overlay frames; the payment frame's messages and React Aria widgets stay out of the
// card, overlay and form frames; React and the appearance compiler stay out of the controller, which renders nothing; the express frame holds no card, controller, credential or link C code; and the wallet vendor strings
// (Google Pay, Apple Pay) appear on their own wallet page only, never on the other wallet page, a frame page or the loader.
// Usage: node scripts/check-chunks.js [dist-dir [wallet-dist-dir]] (default: every dist/v* and dist-wallet/v*). Run after `build`, from `pnpm check:chunks`.
// The scan follows the module graph of each page (see frame-graph.js), lazy chunks included. The loader (not in assets/) and
// the controller carry the controller-only strings by design and are not reachable from a frame page.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { pagesOf, SDK_SITE, WALLET_SITE } from "../headers/page-headers.js";
import { PAGE_SENTINELS, WALLET_PAGE_SENTINELS, WALLET_VENDOR_ONLY } from "./chunk-sentinels.js";
import { distFolders } from "./dist-dirs.js";
import { frameGraph, scriptsOf } from "./frame-graph.js";

// Every page the SDK origin serves, for the wallet strings.
const PAGES = pagesOf(SDK_SITE).map((page) => `${page}.html`);
const WALLET_PAGES = pagesOf(WALLET_SITE).map((page) => `${page}.html`);
const { dirs, walletDirs } = distFolders(process.argv.slice(2));

const hits = [];
let scanned = 0;

// A folder holds exactly its declared pages: a wallet page on the SDK origin's side (or the reverse) would be published there.
function checkPageSet(dir, pages) {
  const found = readdirSync(dir).filter((name) => name.endsWith(".html"));
  for (const page of pages) if (!found.includes(page)) hits.push(`${dir}: missing ${page}`);
  for (const page of found) if (!pages.includes(page)) hits.push(`${dir}: unexpected ${page}`);
  return found;
}

// Scans the scripts of each page in `found` for the strings its entry lists, and counts the chunks scanned.
function scanPages(dir, found, sentinelsByPage) {
  for (const [page, sentinels] of Object.entries(sentinelsByPage)) {
    if (!found.includes(page)) continue;
    for (const [name, bytes] of scriptsOf(frameGraph(dir, page))) {
      scanned += 1;
      const text = bytes.toString("utf8");
      for (const sentinel of sentinels)
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
}

for (const dir of walletDirs)
  scanPages(dir, checkPageSet(dir, WALLET_PAGES), WALLET_PAGE_SENTINELS);
for (const dir of dirs) {
  const found = checkPageSet(dir, PAGES);
  scanPages(dir, found, PAGE_SENTINELS);
  for (const page of PAGES.filter((name) => found.includes(name))) {
    for (const [name, bytes] of scriptsOf(frameGraph(dir, page))) {
      const text = bytes.toString("utf8");
      for (const sentinel of WALLET_VENDOR_ONLY)
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
  const loader = readFileSync(join(dir, "openpurchase.js"), "utf8");
  for (const sentinel of WALLET_VENDOR_ONLY)
    if (loader.includes(sentinel)) hits.push(`openpurchase.js: ${sentinel}`);
}

if (scanned === 0) {
  console.error("check-chunks: no frame chunks found; run the build first");
  process.exit(1);
}
if (hits.length > 0) {
  console.error(`check-chunks: code found outside its place:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`check-chunks: ${scanned} chunks clean`);

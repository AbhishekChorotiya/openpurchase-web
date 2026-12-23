// Build check: code stays in its place. The headless forms code and catalog live in the controller only, so the frame runtimes must not carry
// them; the form frame's messages stay out of the card and overlay frames; the payment frame's messages and React Aria widgets stay out of the
// card, overlay and form frames; React and the appearance compiler stay out of the controller, which renders nothing; the express frame holds no card, controller, credential or link C code; and the wallet vendor strings
// (Google Pay, Apple Pay) appear on their own wallet page only, never on the other wallet page, a frame page or the loader.
// Every banned string must also occur on a page that may carry it (the positive control): a renamed message or a string the minifier
// drops would otherwise leave a ban that can never fire.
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
const { directories, walletDirectories } = distFolders(process.argv.slice(2));

const hits = [];
let scanned = 0;

// A folder holds exactly its declared pages: a wallet page on the SDK origin's side (or the reverse) would be published there.
function checkPageSet(directory, pages) {
  const found = readdirSync(directory).filter((name) => name.endsWith(".html"));
  for (const page of pages) if (!found.includes(page)) hits.push(`${directory}: missing ${page}`);
  for (const page of found)
    if (!pages.includes(page)) hits.push(`${directory}: unexpected ${page}`);
  return found;
}

// Every banned string of either origin, and the ones found on a page that may carry them.
const SENTINELS = new Set(
  [
    ...Object.values(PAGE_SENTINELS),
    ...Object.values(WALLET_PAGE_SENTINELS),
    WALLET_VENDOR_ONLY,
  ].flat(),
);
const carried = new Set();
// No page of the SDK origin may carry a vendor's strings.
const SDK_PAGE_SENTINELS = Object.fromEntries(
  PAGES.map((page) => [page, [...PAGE_SENTINELS[page], ...WALLET_VENDOR_ONLY]]),
);

// Scans the scripts of each page in `found`: a string its entry lists is a hit, any other sentinel is carried where it may be.
function scanPages(directory, found, bannedByPage) {
  for (const [page, banned] of Object.entries(bannedByPage)) {
    if (!found.includes(page)) continue;
    for (const [name, bytes] of scriptsOf(frameGraph(directory, page))) {
      scanned += 1;
      const text = bytes.toString("utf8");
      for (const sentinel of SENTINELS) {
        if (!text.includes(sentinel)) continue;
        if (banned.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
        else carried.add(sentinel);
      }
    }
  }
}

for (const directory of walletDirectories)
  scanPages(directory, checkPageSet(directory, WALLET_PAGES), WALLET_PAGE_SENTINELS);
for (const directory of directories) {
  scanPages(directory, checkPageSet(directory, PAGES), SDK_PAGE_SENTINELS);
  const loader = readFileSync(join(directory, "openpurchase.js"), "utf8");
  for (const sentinel of WALLET_VENDOR_ONLY)
    if (loader.includes(sentinel)) hits.push(`openpurchase.js: ${sentinel}`);
}

if (scanned === 0) {
  console.error("check-chunks: no frame chunks found; run the build first");
  process.exit(1);
}
const dead = [...SENTINELS].filter((sentinel) => !carried.has(sentinel));
if (hits.length > 0)
  console.error(`check-chunks: code found outside its place:\n${hits.join("\n")}`);
if (dead.length > 0)
  console.error(
    `check-chunks: on no page that may carry them, so their ban proves nothing (chunk-sentinels.js):\n${dead.join("\n")}`,
  );
if (hits.length > 0 || dead.length > 0) process.exit(1);
console.log(`check-chunks: ${scanned} chunks clean`);

// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them,
// the form frame's own messages stay out of the card and overlay frames, and the payment frame's messages and React Aria
// widgets stay out of the card, overlay and form frames.
// Usage: node scripts/check-chunks.js [dist-dir [wallet-dist-dir]] (default: every dist/v* and dist-wallet/v*). Run after `build`, from `pnpm size`.
// The scan follows the module graph of each frame page (see frame-graph.js), lazy chunks included. The loader (not in
// assets/) and the controller carry these strings by design and are not reachable from a frame page.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { frameGraph } from "./frame-graph.js";

// Message types of the forms RPC, and keys of the forms catalog (en.forms.json); none may reach a frame runtime.
const CONTROLLER_ONLY = [
  "form.schema",
  "form.validate",
  "billing.address.first_name",
  "billing.address.line1",
  "shipping.address.zip",
];
// Message types of the form frame's link; only the controller and the form frame may carry them.
const FORM_ONLY = ["form.project", "form.collect", "form.errors", "form.stale"];

// Message types of the payment frame's links; only the controller, the loader and the payment frame may carry them.
const PAYMENT_LINK_ONLY = [
  "payment.collect",
  "payment.errors",
  "payment.settled",
  "payment.stale",
  "payment.view",
  "payment.changed",
  "element.collapse",
];
// Strings that only the React Aria tabs, disclosure and radio modules carry (the `payment-aria` chunk group in
// vite.frames.config.js): the payment frame's, and they must not reach `ui`, which the other visible frames load.
const PAYMENT_ARIA_ONLY = ["tablist", "tabpanel", "DisclosureGroup"];
const PAYMENT_ONLY = [...PAYMENT_LINK_ONLY, ...PAYMENT_ARIA_ONLY];

// Vendor strings; only the wallet pages may carry them: not the loader, the controller or any frame of the SDK origin.
// Each vendor's strings are also kept off the other vendor's page.
const GOOGLE_ONLY = ["google.payments.api", "pay.google.com"];
const APPLE_ONLY = ["ApplePaySession"];
const WALLET_VENDOR_ONLY = [...GOOGLE_ONLY, ...APPLE_ONLY];
// Link C's messages (authorization, validation, click, enabled, stale, failed): the controller and the wallet page carry them. The express frame hands link C over
// and never parses it, and no card frame has any use for it.
const WALLET_LINK_ONLY = [
  "wallet.authorize",
  "wallet.validate",
  "wallet.click",
  "wallet.enabled",
  "wallet.stale",
  "wallet.failed",
];
// Controller and credential code: the express frame and the wallet pages never hold or ask for any of it.
const SESSION_ONLY = ["session.init", "payment.retrieve", "frame.expect", "navigate.request"];
const CREDENTIALS = ["clientSecret", "publishableKey"];
const CARD_ONLY = ["secure_input.collect", "react-dom"];

// The strings each frame page's graph must not contain.
const PAGE_SENTINELS = {
  "element.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "overlay.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "form.html": [...CONTROLLER_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "payment.html": [...CONTROLLER_ONLY, ...WALLET_LINK_ONLY],
  // On the SDK origin, framing the wallet page: no card, controller or credential code, and no link C message.
  "express.html": [
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...WALLET_LINK_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
};
// The wallet pages: vendor code only, on the wallet origin, beside none of the SDK origin's code.
const WALLET_PAGE_SENTINELS = {
  "google-pay.html": [
    ...APPLE_ONLY,
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
  "apple-pay.html": [
    ...GOOGLE_ONLY,
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
};
// Every page the SDK origin serves, for the wallet strings.
const PAGES = ["controller.html", ...Object.keys(PAGE_SENTINELS)];

const versionDirs = (root) =>
  readdirSync(root)
    .filter((name) => name.startsWith("v"))
    .map((name) => join(root, name));
const dirs = process.argv[2] ? [resolve(process.argv[2])] : versionDirs(resolve("dist"));
const walletDirs = process.argv[2]
  ? process.argv.slice(3, 4).map((dir) => resolve(dir))
  : versionDirs(resolve("dist-wallet"));

const hits = [];
let scanned = 0;

// A folder holds exactly its declared pages: a wallet page on the SDK origin's side (or the reverse) would be published there.
function checkPageSet(dir, pages) {
  const found = readdirSync(dir).filter((name) => name.endsWith(".html"));
  for (const page of pages) if (!found.includes(page)) hits.push(`${dir}: missing ${page}`);
  for (const page of found) if (!pages.includes(page)) hits.push(`${dir}: unexpected ${page}`);
  return found;
}

for (const dir of walletDirs) {
  const found = checkPageSet(dir, Object.keys(WALLET_PAGE_SENTINELS));
  for (const [page, sentinels] of Object.entries(WALLET_PAGE_SENTINELS)) {
    if (!found.includes(page)) continue;
    for (const [name, bytes] of frameGraph(dir, page)) {
      if (!name.endsWith(".js")) continue;
      scanned += 1;
      const text = bytes.toString("utf8");
      for (const sentinel of sentinels)
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
}
for (const dir of dirs) {
  const found = checkPageSet(dir, PAGES);
  for (const [page, sentinels] of Object.entries(PAGE_SENTINELS)) {
    if (!found.includes(page)) continue;
    for (const [name, bytes] of frameGraph(dir, page)) {
      if (!name.endsWith(".js")) continue;
      scanned += 1;
      const text = bytes.toString("utf8");
      for (const sentinel of sentinels)
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
  for (const page of PAGES.filter((name) => found.includes(name))) {
    for (const [name, bytes] of frameGraph(dir, page)) {
      if (!name.endsWith(".js")) continue;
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

// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them,
// the form frame's own messages stay out of the card and overlay frames, and the payment frame's messages and React Aria
// widgets stay out of the card, overlay and form frames.
// Usage: node scripts/check-chunks.js [dist-dir] (default: every dist/v*). Run after `build`, from `pnpm size`.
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

// The wallet host is its own build (`wallet-host.js`), loaded by the loader on the merchant page: no frame page or the controller
// may reach it, it may carry no loader, controller or credential code, and no other file may carry a wallet vendor's script.
const WALLET_HOST_EXPORT = "mountWalletHost";
const WALLET_HOST_FORBIDDEN = [
  "session.init",
  "payment.retrieve",
  "frame.expect",
  "navigate.request",
  "form.schema",
  "clientSecret",
  "publishableKey",
];
// Vendor strings (none yet: the Google Pay runtime arrives with the wallet runtimes); only the wallet host may carry them.
const WALLET_VENDOR_ONLY = ["google.payments.api", "pay.google.com"];

// The strings each frame page's graph must not contain.
const PAGE_SENTINELS = {
  "element.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY],
  "overlay.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY],
  "form.html": [...CONTROLLER_ONLY, ...PAYMENT_ONLY],
  "payment.html": CONTROLLER_ONLY,
};
// Every page the SDK origin serves, for the wallet strings.
const PAGES = ["controller.html", ...Object.keys(PAGE_SENTINELS)];

const root = resolve(process.argv[2] ?? "dist");
const dirs = process.argv[2]
  ? [root]
  : readdirSync(root)
      .filter((name) => name.startsWith("v"))
      .map((name) => join(root, name));

const hits = [];
let scanned = 0;
for (const dir of dirs) {
  for (const [page, sentinels] of Object.entries(PAGE_SENTINELS)) {
    for (const [name, bytes] of frameGraph(dir, page)) {
      if (!name.endsWith(".js")) continue;
      scanned += 1;
      const text = bytes.toString("utf8");
      for (const sentinel of sentinels)
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
  for (const page of PAGES) {
    for (const [name, bytes] of frameGraph(dir, page)) {
      if (!name.endsWith(".js")) continue;
      const text = bytes.toString("utf8");
      for (const sentinel of [WALLET_HOST_EXPORT, ...WALLET_VENDOR_ONLY])
        if (text.includes(sentinel)) hits.push(`${page} ${name}: ${sentinel}`);
    }
  }
  // The loader checks the module's shape by the export's name, so it carries that string by design.
  const loader = readFileSync(join(dir, "openpurchase.js"), "utf8");
  // The minifier must keep the `import()` of the wallet host, or an express element would never load it.
  if (!/import\([^)]*wallet-host\.js/.test(loader))
    hits.push("openpurchase.js: no import() of wallet-host.js");
  for (const sentinel of WALLET_VENDOR_ONLY)
    if (loader.includes(sentinel)) hits.push(`openpurchase.js: ${sentinel}`);
  const walletHost = readFileSync(join(dir, "wallet-host.js"), "utf8");
  for (const sentinel of WALLET_HOST_FORBIDDEN)
    if (walletHost.includes(sentinel)) hits.push(`wallet-host.js: ${sentinel}`);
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

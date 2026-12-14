// Build check: the headless forms code and catalog live in the controller only, so the frame runtimes must not carry them,
// the form frame's own messages stay out of the card and overlay frames, and the payment frame's messages and React Aria
// widgets stay out of the card, overlay and form frames.
// Usage: node scripts/check-chunks.js [dist-dir] (default: every dist/v*). Run after `build`, from `pnpm size`.
// The scan follows the module graph of each frame page (see frame-graph.js), lazy chunks included. The loader (not in
// assets/) and the controller carry these strings by design and are not reachable from a frame page.
import { readdirSync } from "node:fs";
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

// The strings each frame page's graph must not contain.
const PAGE_SENTINELS = {
  "element.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY],
  "overlay.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY],
  "form.html": [...CONTROLLER_ONLY, ...PAYMENT_ONLY],
  "payment.html": CONTROLLER_ONLY,
};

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
}

if (scanned === 0) {
  console.error("check-chunks: no frame chunks found; run the build first");
  process.exit(1);
}
if (hits.length > 0) {
  console.error(`check-chunks: forms or payment code found outside its frame:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`check-chunks: ${scanned} chunks clean`);

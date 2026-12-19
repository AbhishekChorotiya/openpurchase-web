// Manual canary (not in CI, needs the network): loads PayPal's REAL v6 core script, at the version this build pins, under the PayPal wallet
// page's real response headers, in Chromium, Firefox and WebKit, and reports what the fake in `support/fake-paypal.ts` cannot know:
// every `securitypolicyviolation` (a new Trusted Types policy name, a host or path the header does not allow) and every method name of
// the real API that the fake and the page rely on but the real SDK no longer has, and the closed-popup error text the page reads as a cancel.
// It uses `clientId: "test"`, which PayPal's SDK accepts for `createInstance` but not for `findEligibleMethods`: so it covers the script
// load, the policy names and the API's shape, NOT eligibility, the button's attributes, the popup or an order (the owner's sandbox run, doc 22).
// Usage: pnpm --filter @repo/e2e canary:paypal [chromium firefox webkit]. Exit 1 on any violation or missing name.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { chromium, firefox, webkit } from "@playwright/test";

import { sdkDefines } from "../../sdk/build-config.js";
import { pageHeaders } from "../../sdk/headers/page-headers.js";

const browsers = { chromium, firefox, webkit };
const wanted = process.argv.slice(2).length > 0 ? process.argv.slice(2) : Object.keys(browsers);

// The names the page and the fake use: `src/wallet-page/paypal/paypal-api.ts` and `support/fake-paypal.ts`.
const EXPECTED = {
  paypal: ["createInstance", "isBrowserSupportedByPayPal"],
  instance: ["findEligibleMethods", "createPayPalOneTimePaymentSession"],
  session: ["start"],
};

// The pinned version is read from the page's own source, so the canary can never test another one than the page loads.
const source = readFileSync(
  new URL("../../sdk/src/wallet-page/paypal/paypal-api.ts", import.meta.url),
  "utf8",
);
const version = /const SDK_VERSION = "([\d.]+)"/.exec(source)?.[1];
if (version === undefined) throw new Error("the pinned PayPal SDK version was not found");
// The text the page reads a closed popup by (a cancel, not an error): the real script must still say it.
const windowClosed = /const WINDOW_CLOSED_MESSAGE = "([^"]+)"/.exec(source)?.[1];
if (windowClosed === undefined) throw new Error("the PayPal window-closed message was not found");

const defines = sdkDefines("development");
const { headers } = pageHeaders(defines)["paypal.html"];
const host =
  JSON.parse(defines.__OP_WALLET_ENVIRONMENT__) === "production"
    ? "https://www.paypal.com"
    : "https://www.sandbox.paypal.com";
const url = `${host}/web-sdk/v${version}/core`;

// What runs in the page: the way the wallet page loads the script (a Trusted Types policy for the one URL), then the calls of the page.
const script = `
const names = [];
const violations = [];
const result = { version: undefined, policies: names, violations, missing: [], error: undefined, done: false };
window.__canary = result;
document.addEventListener("securitypolicyviolation", (event) => {
  violations.push(event.effectiveDirective + " " + event.blockedURI);
});
const url = ${JSON.stringify(url)};
const create = trustedTypes.createPolicy.bind(trustedTypes);
trustedTypes.createPolicy = (name, rules) => {
  names.push(name);
  return create(name, rules);
};
const loader = trustedTypes.createPolicy("openpurchase", {
  createScriptURL: (asked) => {
    if (asked !== url) throw new TypeError("script URL not allowed");
    return asked;
  },
});
const lack = (kind, object, expected) => {
  for (const name of expected) if (typeof object[name] !== "function") result.missing.push(kind + "." + name);
};
const tag = document.createElement("script");
tag.onerror = () => {
  result.error = "the script did not load";
  result.done = true;
};
tag.onload = async () => {
  try {
    result.version = window.paypal.version;
    lack("paypal", window.paypal, ${JSON.stringify(EXPECTED.paypal)});
    const instance = await window.paypal.createInstance({ clientId: "test", components: ["paypal-payments"] });
    lack("instance", instance, ${JSON.stringify(EXPECTED.instance)});
    const session = instance.createPayPalOneTimePaymentSession({ onApprove() {}, onCancel() {}, onError() {} });
    lack("session", session, ${JSON.stringify(EXPECTED.session)});
    if (customElements.get("paypal-button") === undefined) result.missing.push("element.paypal-button");
  } catch (error) {
    result.error = String(error && error.message);
  }
  result.done = true;
};
tag.src = loader.createScriptURL(url);
document.head.append(tag);
`;

const server = createServer((request, response) => {
  if (request.url === "/canary.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(script);
    return;
  }
  response.writeHead(200, { ...headers, "content-type": "text/html" });
  response.end('<!doctype html><meta charset="utf-8"><script src="/canary.js"></script>');
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

// The script's own text, read once outside the page (no CORS, no header): it must still contain what the page reads a closed popup by.
const isWindowClosedPinned = (await (await fetch(url)).text()).includes(windowClosed);
if (!isWindowClosedPinned) console.log(`message.window_closed: "${windowClosed}" is not in ${url}`);

let isFailed = !isWindowClosedPinned;
for (const name of wanted) {
  const launcher = browsers[name];
  if (launcher === undefined) throw new Error(`unknown browser ${name}`);
  const browser = await launcher.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction("window.__canary?.done === true", undefined, { timeout: 30_000 });
  const result = await page.evaluate("window.__canary");
  await browser.close();
  const problems = [
    ...result.violations,
    ...result.missing,
    ...(result.error ? [result.error] : []),
  ];
  console.log(
    `${name}: PayPal ${result.version ?? "?"} (pinned ${version}); policies ${result.policies.join(", ") || "none"}`,
  );
  for (const problem of problems) console.log(`  ${problem}`);
  if (problems.length > 0) isFailed = true;
}
server.close();
console.log(
  isFailed ? "canary: FAILED" : "canary: ok (script load, policy names and API shape only)",
);
process.exit(isFailed ? 1 : 0);

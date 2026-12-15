// Runs check-chunks.js against a clean and a polluted fixture dist.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("check-chunks.js", import.meta.url));
const dirs = [];

const LOADER = 'import("https://sdk.example/v1/wallet-host.js")';
const WALLET_HOST = "export const mountWalletHost = () => {}";

// `entries` are the chunks every frame page loads; `pages` overrides that for single pages. Chunks they import follow by the graph.
// `built` replaces the loader and the wallet host file, which sit beside the pages in a real build.
function run(files, entries = [], pages = {}, built = {}) {
  const dist = mkdtempSync(join(tmpdir(), "check-chunks-"));
  dirs.push(dist);
  mkdirSync(join(dist, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, "assets", name), text);
  const scriptTags = (names) =>
    names.map((name) => `<script type="module" src="/v1/assets/${name}"></script>`).join("\n");
  for (const page of [
    "controller.html",
    "element.html",
    "overlay.html",
    "form.html",
    "payment.html",
  ])
    writeFileSync(join(dist, page), scriptTags(pages[page] ?? entries));
  writeFileSync(join(dist, "openpurchase.js"), built.loader ?? LOADER);
  writeFileSync(join(dist, "wallet-host.js"), built.walletHost ?? WALLET_HOST);
  return spawnSync(process.execPath, [script, dist], { encoding: "utf8" });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("check-chunks", () => {
  it("passes when only the controller carries forms strings", () => {
    const result = run(
      {
        "controller-a.js": 'x("form.schema","billing.address.line1")',
        "element-a.js": 'import{a}from"./shared-a.js";render()',
        "shared-a.js": "x()",
      },
      ["element-a.js"],
    );
    expect(result.status).toBe(0);
  });

  it("fails when a chunk a frame imports carries an RPC type or a catalog key", () => {
    const rpc = run(
      { "element-a.js": 'import{a}from"./shared-a.js";', "shared-a.js": 'send("form.validate")' },
      ["element-a.js"],
    );
    expect(rpc.status).toBe(1);
    expect(rpc.stderr).toContain("shared-a.js: form.validate");
    const lazy = run(
      {
        "overlay-a.js": 'import("./lazy-a.js")',
        "lazy-a.js": '{"billing.address.first_name":"x"}',
      },
      ["overlay-a.js"],
    );
    expect(lazy.status).toBe(1);
  });

  it("fails when a lazy chunk imported with a backtick carries a sentinel", () => {
    const result = run(
      { "element-a.js": "import(`./lazy-a.js`)", "lazy-a.js": 'send("form.validate")' },
      ["element-a.js"],
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("lazy-a.js: form.validate");
  });

  it("keeps the form frame's link messages out of the card and overlay frames only", () => {
    const files = { "form-a.js": 'send("form.project","form.collect")', "element-a.js": "x()" };
    const clean = run(files, [], { "form.html": ["form-a.js"], "element.html": ["element-a.js"] });
    expect(clean.status).toBe(0);
    const polluted = run(files, ["form-a.js"], { "form.html": ["form-a.js"] });
    expect(polluted.status).toBe(1);
    expect(polluted.stderr).toContain("element.html form-a.js: form.project");
    expect(polluted.stderr).toContain("overlay.html form-a.js: form.collect");
    expect(polluted.stderr).not.toContain("form.html form-a.js");
  });

  it("keeps the payment frame's link messages and React Aria widgets out of the card, overlay and form frames only", () => {
    const files = {
      "payment-a.js": 'send("payment.collect","payment.view","element.collapse")',
      "aria-a.js": 'role("tablist","tabpanel")',
      "element-a.js": "x()",
    };
    const pages = {
      "payment.html": ["payment-a.js", "aria-a.js"],
      "element.html": ["element-a.js"],
      "overlay.html": ["element-a.js"],
      "form.html": ["element-a.js"],
    };
    expect(run(files, [], pages).status).toBe(0);
    const polluted = run(files, [], { ...pages, "form.html": ["payment-a.js", "aria-a.js"] });
    expect(polluted.status).toBe(1);
    expect(polluted.stderr).toContain("form.html payment-a.js: payment.collect");
    expect(polluted.stderr).toContain("form.html aria-a.js: tablist");
    expect(polluted.stderr).not.toContain("payment.html payment-a.js");
    const leaked = run(files, [], { ...pages, "element.html": ["element-a.js", "aria-a.js"] });
    expect(leaked.status).toBe(1);
    expect(leaked.stderr).toContain("element.html aria-a.js: tabpanel");
  });

  it("fails when the payment frame carries controller-only strings", () => {
    const result = run({ "payment-a.js": 'x("form.validate")' }, [], {
      "payment.html": ["payment-a.js"],
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("payment.html payment-a.js: form.validate");
  });

  it("fails when the form frame carries controller-only strings", () => {
    const result = run({ "form-a.js": 'x("billing.address.line1")' }, [], {
      "form.html": ["form-a.js"],
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("form.html form-a.js: billing.address.line1");
  });

  it("keeps the wallet host out of every page, and the vendor scripts out of everything but the host", () => {
    const files = { "page-a.js": 'x("mountWalletHost")', "other-a.js": "x()" };
    const reached = run(files, ["other-a.js"], { "controller.html": ["page-a.js"] });
    expect(reached.status).toBe(1);
    expect(reached.stderr).toContain("controller.html page-a.js: mountWalletHost");
    const vendor = run({ "page-a.js": 'load("https://pay.google.com/gp/p/js/pay.js")' }, [
      "page-a.js",
    ]);
    expect(vendor.status).toBe(1);
    expect(vendor.stderr).toContain("element.html page-a.js: pay.google.com");
    const inLoader = run(
      { "other-a.js": "x()" },
      ["other-a.js"],
      {},
      { loader: `${LOADER};google.payments.api` },
    );
    expect(inLoader.status).toBe(1);
    expect(inLoader.stderr).toContain("openpurchase.js: google.payments.api");
    const clean = run(
      { "other-a.js": "x()" },
      ["other-a.js"],
      {},
      { walletHost: `${WALLET_HOST};google.payments.api` },
    );
    expect(clean.status).toBe(0);
  });

  it("keeps loader, controller and credential code out of the wallet host", () => {
    const result = run(
      { "other-a.js": "x()" },
      ["other-a.js"],
      {},
      { walletHost: `${WALLET_HOST};send("frame.expect","clientSecret")` },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("wallet-host.js: frame.expect");
    expect(result.stderr).toContain("wallet-host.js: clientSecret");
  });

  it("fails when the loader no longer imports the wallet host", () => {
    const result = run({ "other-a.js": "x()" }, ["other-a.js"], {}, { loader: "x()" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no import() of wallet-host.js");
  });

  it("fails when there is nothing to scan", () => {
    expect(run({ "controller-a.js": "x()" }).status).toBe(1);
  });
});

// Runs check-chunks.js against a clean and a polluted fixture dist.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { PAGE_SENTINELS, WALLET_PAGE_SENTINELS, WALLET_VENDOR_ONLY } from "./chunk-sentinels.js";

const script = fileURLToPath(new URL("check-chunks.js", import.meta.url));
const directories = [];

const LOADER = "x()";
// What the sourcemap of a fixture's script says unless a test gives one: a package, so the duplicate check has something to read.
const sourceMap = (...sources) => JSON.stringify({ sources });
const ZOD = "/repo/node_modules/.pnpm/zod@4.6.7/node_modules/zod/index.js";
const SENTINELS = [
  ...new Set(
    [
      ...Object.values(PAGE_SENTINELS),
      ...Object.values(WALLET_PAGE_SENTINELS),
      WALLET_VENDOR_ONLY,
    ].flat(),
  ),
];
const EMPTY_WALLET = {
  files: {},
  pages: { "google-pay.html": [], "apple-pay.html": [], "paypal.html": [] },
};

// `entries` are the chunks every frame page loads; `pages` overrides that for single pages. Chunks they import follow by the graph.
// `built` replaces the loader file, which sits beside the pages in a real build.
function run(files, entries = [], pages = {}, built = {}) {
  return runBoth(files, { entries, pages, built }).result;
}

// `maps` replaces the sourcemap of an SDK-origin chunk. `wallet` is the wallet build's chunks and pages ({ page: [chunk, ...] }). Each page also loads a control chunk with every
// sentinel it may carry, except those in `without`, so the positive control passes; `without: null` writes no control chunk.
function runBoth(
  files,
  { entries = [], pages = {}, built = {}, maps = {}, wallet = EMPTY_WALLET, without = [] } = {},
) {
  const dist = mkdtempSync(join(tmpdir(), "check-chunks-"));
  const walletDist = mkdtempSync(join(tmpdir(), "check-chunks-wallet-"));
  directories.push(dist, walletDist);
  const writeScript = (file, text, map = sourceMap(ZOD)) => {
    writeFileSync(file, text);
    writeFileSync(`${file}.map`, map);
  };
  const writeAssets = (directory, chunks, chunkMaps = {}) => {
    mkdirSync(join(directory, "assets"));
    for (const [name, text] of Object.entries(chunks))
      writeScript(join(directory, "assets", name), text, chunkMaps[name]);
  };
  const writePage = (directory, page, names, banned) => {
    const chunks = [...names];
    if (without !== null) {
      const allowed = SENTINELS.filter((one) => !banned.includes(one) && !without.includes(one));
      writeScript(join(directory, "assets", `control-${page}.js`), `x(${JSON.stringify(allowed)})`);
      chunks.push(`control-${page}.js`);
    }
    const tags = chunks.map((name) => `<script type="module" src="/v1/assets/${name}"></script>`);
    writeFileSync(join(directory, page), tags.join("\n"));
  };
  writeAssets(dist, files, maps);
  for (const [page, banned] of Object.entries(PAGE_SENTINELS))
    writePage(dist, page, pages[page] ?? entries, [...banned, ...WALLET_VENDOR_ONLY]);
  writeScript(join(dist, "openpurchase.js"), built.loader ?? LOADER, built.loaderMap);
  writeAssets(walletDist, wallet.files);
  for (const [page, names] of Object.entries(wallet.pages))
    writePage(walletDist, page, names, WALLET_PAGE_SENTINELS[page] ?? []);
  const args = [script, dist, walletDist];
  return { result: spawnSync(process.execPath, args, { encoding: "utf8" }), dist };
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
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

  it("fails when the controller loads React or the appearance compiler through a chunk it shares", () => {
    const runController = (text) =>
      run(
        { "controller-a.js": 'import{a}from"./shared-a.js";', "shared-a.js": text, "el.js": "x()" },
        ["el.js"],
        { "controller.html": ["controller-a.js"] },
      );
    const theme = runController('css("@layer op.theme")');
    expect(theme.status).toBe(1);
    expect(theme.stderr).toContain("controller.html shared-a.js: op.theme");
    expect(runController('x("react-dom")').status).toBe(1);
    expect(runController("isRecord()").status).toBe(0);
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

  it("keeps the vendor scripts out of the loader and every page of the SDK origin", () => {
    const vendor = run({ "page-a.js": 'load("https://pay.google.com/gp/p/js/pay.js")' }, [
      "page-a.js",
    ]);
    expect(vendor.status).toBe(1);
    expect(vendor.stderr).toContain("element.html page-a.js: pay.google.com");
    const inLoader = run(
      { "other-a.js": "x()" },
      ["other-a.js"],
      {},
      { loader: `${LOADER};PaymentsClient` },
    );
    expect(inLoader.status).toBe(1);
    expect(inLoader.stderr).toContain("openpurchase.js: PaymentsClient");
  });

  describe("the express frame and the wallet pages", () => {
    const express = (files) => run(files, [], { "express.html": Object.keys(files) });

    it("keeps card, controller, credential and link C code out of the express frame", () => {
      expect(express({ "express-a.js": "x()" }).status).toBe(0);
      for (const sentinel of [
        "form.validate",
        "form.project",
        "payment.view",
        "secure_input.collect",
        "react-dom",
        "session.init",
        "clientSecret",
        "wallet.authorize",
        "wallet.click",
        "wallet.order",
      ]) {
        const result = express({ "express-a.js": `x("${sentinel}")` });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`express.html express-a.js: ${sentinel}`);
      }
    });

    it("keeps link C's messages out of the card frames too", () => {
      const result = run({ "page-a.js": 'x("wallet.authorize")' }, ["page-a.js"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("element.html page-a.js: wallet.authorize");
    });

    it("keeps the vendor scripts out of the express frame", () => {
      const result = express({ "express-a.js": 'load("https://pay.google.com/gp/p/js/pay.js")' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("express.html express-a.js: pay.google.com");
    });

    const wallet = (
      files,
      pages = { "google-pay.html": Object.keys(files), "apple-pay.html": [], "paypal.html": [] },
    ) => ({
      files,
      pages,
    });

    it("lets the wallet page carry vendor and link C code, and nothing from the SDK origin's frames", () => {
      const clean = runBoth(
        { "other-a.js": "x()" },
        {
          entries: ["other-a.js"],
          wallet: wallet({ "gp-a.js": 'x("pay.google.com","wallet.authorize")' }),
        },
      );
      expect(clean.result.status).toBe(0);
      for (const sentinel of [
        "form.validate",
        "payment.collect",
        "tablist",
        "secure_input.collect",
        "react-dom",
        "frame.expect",
        "publishableKey",
      ]) {
        const { result } = runBoth(
          { "other-a.js": "x()" },
          { entries: ["other-a.js"], wallet: wallet({ "gp-a.js": `x("${sentinel}")` }) },
        );
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`google-pay.html gp-a.js: ${sentinel}`);
      }
    });

    it("fails when a wallet page is among the SDK origin's pages, or one is missing from either side", () => {
      const planted = runBoth({ "other-a.js": "x()" }, { entries: ["other-a.js"] });
      writeFileSync(join(planted.dist, "google-pay.html"), "");
      const onSdkOrigin = spawnSync(process.execPath, [script, planted.dist], {
        encoding: "utf8",
      });
      expect(onSdkOrigin.status).toBe(1);
      expect(onSdkOrigin.stderr).toContain("unexpected google-pay.html");
      const apart = runBoth(
        { "other-a.js": "x()" },
        {
          entries: ["other-a.js"],
          wallet: wallet(
            { "gp-a.js": "x()" },
            {
              "google-pay.html": ["gp-a.js"],
              "apple-pay.html": [],
              "paypal.html": [],
              "element.html": ["gp-a.js"],
            },
          ),
        },
      );
      expect(apart.result.status).toBe(1);
      expect(apart.result.stderr).toContain("unexpected element.html");
      const missing = runBoth(
        { "other-a.js": "x()" },
        { entries: ["other-a.js"], wallet: wallet({}, {}) },
      );
      expect(missing.result.status).toBe(1);
      expect(missing.result.stderr).toContain("missing google-pay.html");
      expect(missing.result.stderr).toContain("missing apple-pay.html");
      expect(missing.result.stderr).toContain("missing paypal.html");
    });

    it("keeps each vendor's code off the other vendor's wallet page and off the SDK origin", () => {
      const both = (google, apple, paypal = "x()") =>
        runBoth(
          { "other-a.js": "x()" },
          {
            entries: ["other-a.js"],
            wallet: wallet(
              { "gp-a.js": google, "ap-a.js": apple, "pp-a.js": paypal },
              {
                "google-pay.html": ["gp-a.js"],
                "apple-pay.html": ["ap-a.js"],
                "paypal.html": ["pp-a.js"],
              },
            ),
          },
        ).result;
      expect(
        both('x("pay.google.com")', 'x("ApplePaySession")', 'x("paypal-button","paypal.com")')
          .status,
      ).toBe(0);
      const onGoogle = both('x("paypal-button")', "x()");
      expect(onGoogle.status).toBe(1);
      expect(onGoogle.stderr).toContain("google-pay.html gp-a.js: paypal-button");
      const onApple = both("x()", 'x("createPayPalOneTimePaymentSession")');
      expect(onApple.status).toBe(1);
      expect(onApple.stderr).toContain("apple-pay.html ap-a.js: createPayPalOneTimePaymentSession");
      const paypal = both("x()", "x()", 'x("pay.google.com","ApplePaySession")');
      expect(paypal.status).toBe(1);
      expect(paypal.stderr).toContain("paypal.html pp-a.js: pay.google.com");
      expect(paypal.stderr).toContain("paypal.html pp-a.js: ApplePaySession");
      const apple = both('x("ApplePaySession")', "x()");
      expect(apple.status).toBe(1);
      expect(apple.stderr).toContain("google-pay.html gp-a.js: ApplePaySession");
      const google = both("x()", 'x("PaymentsClient")');
      expect(google.status).toBe(1);
      expect(google.stderr).toContain("apple-pay.html ap-a.js: PaymentsClient");
      const sdk = run({ "page-a.js": "new ApplePaySession(3,{})" }, ["page-a.js"]);
      expect(sdk.status).toBe(1);
      expect(sdk.stderr).toContain("element.html page-a.js: ApplePaySession");
      const validate = express({ "express-a.js": 'x("wallet.validate")' });
      expect(validate.status).toBe(1);
    });

    it("keeps the link C requests of one wallet off the other wallets' pages", () => {
      const both = (google, apple, paypal = "x()") =>
        runBoth(
          { "other-a.js": "x()" },
          {
            entries: ["other-a.js"],
            wallet: wallet(
              { "gp-a.js": google, "ap-a.js": apple, "pp-a.js": paypal },
              {
                "google-pay.html": ["gp-a.js"],
                "apple-pay.html": ["ap-a.js"],
                "paypal.html": ["pp-a.js"],
              },
            ),
          },
        ).result;
      expect(both("x()", 'x("wallet.validate")', 'x("wallet.order")').status).toBe(0);
      const onGoogle = both('x("wallet.validate","wallet.order")', "x()");
      expect(onGoogle.status).toBe(1);
      expect(onGoogle.stderr).toContain("google-pay.html gp-a.js: wallet.validate");
      expect(onGoogle.stderr).toContain("google-pay.html gp-a.js: wallet.order");
      const onApple = both("x()", 'x("wallet.order")');
      expect(onApple.status).toBe(1);
      expect(onApple.stderr).toContain("apple-pay.html ap-a.js: wallet.order");
      const onPaypal = both("x()", "x()", 'x("wallet.validate")');
      expect(onPaypal.status).toBe(1);
      expect(onPaypal.stderr).toContain("paypal.html pp-a.js: wallet.validate");
    });
  });

  it("fails when a sentinel occurs on no page that may carry it", () => {
    for (const sentinel of ["form.validate", "PaymentsClient", "secure_input.collect"]) {
      const { result } = runBoth({}, { without: [sentinel] });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `their ban proves nothing (chunk-sentinels.js):\n${sentinel}`,
      );
    }
  });

  describe("two copies of a package", () => {
    const own = "/repo/core/node_modules/.pnpm/zod@4.6.7/node_modules/zod/mini.js";
    const hoisted = "/repo/node_modules/.pnpm/zod@4.6.7/node_modules/zod/mini.js";
    const files = { "controller-a.js": 'import{a}from"./shared-a.js";', "shared-a.js": "x()" };
    const pages = { "controller.html": ["controller-a.js"] };
    const check = (shared) =>
      runBoth(files, {
        pages,
        maps: { "controller-a.js": sourceMap(hoisted), "shared-a.js": sourceMap(shared) },
      }).result;

    it("fails when one build takes a package from two folders, the same version included", () => {
      const result = check(own);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/two copies of zod, from .* and .*core\/node_modules/);
    });

    it("passes when both files come from one folder, a scoped package's folder apart", () => {
      expect(check(hoisted).status).toBe(0);
      const scoped = "/repo/node_modules/.pnpm/a/node_modules/@formatjs/intl/index.js";
      expect(check(scoped).status).toBe(0);
    });

    it("fails when the loader takes its own copy", () => {
      const result = run({ "controller-a.js": "x()" }, [], pages, {
        loaderMap: sourceMap(own),
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("two copies of zod");
    });
  });

  it("fails when there is nothing to scan", () => {
    const { result } = runBoth({ "controller-a.js": "x()" }, { without: null });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no frame chunks found");
  });
});

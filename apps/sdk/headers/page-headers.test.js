// The per-page header table: strict everywhere except the declared wallet vendor page.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sdkDefines } from "../build-config.js";
import { PAGE_SENTINELS, WALLET_PAGE_SENTINELS } from "../scripts/chunk-sentinels.js";
import { WALLET_PAGES as WALLET_RUNTIMES } from "../src/shared/wallets/wallet-pages.js";
import { paypalSdkUrl } from "../src/wallet-page/paypal/paypal-api.js";
import frames from "../vite.frames.config.js";
import wallet from "../vite.wallet.config.js";
import { pageHeaders, pagesOf, SDK_SITE, WALLET_SITE } from "./page-headers.js";

const app = join(import.meta.dirname, "..");
const readJson = (file) => JSON.parse(readFileSync(join(app, file), "utf8"));
const inputsOf = (config) =>
  Object.keys(config({ mode: "development" }).build.rolldownOptions.input).sort();

const table = pageHeaders(sdkDefines("development"));
const csp = (page) => table[page].headers["Content-Security-Policy"];
const parse = (policy) =>
  Object.fromEntries(
    policy.split("; ").map((directive) => {
      const [name, ...values] = directive.split(" ");
      return [name, values];
    }),
  );

const SDK_PAGES = Object.keys(table).filter((page) => table[page].site === SDK_SITE);
const WALLET_PAGES = Object.keys(table).filter((page) => table[page].site === WALLET_SITE);

describe("pageHeaders", () => {
  it("declares every frame page and the wallet vendor pages", () => {
    expect(SDK_PAGES.sort()).toEqual([
      "controller.html",
      "element.html",
      "express.html",
      "form.html",
      "overlay.html",
      "payment.html",
    ]);
    expect(WALLET_PAGES.sort()).toEqual(["apple-pay.html", "google-pay.html", "paypal.html"]);
  });

  it.each(SDK_PAGES)("%s is strict: Trusted Types, no inline, no vendor host", (page) => {
    const policy = parse(csp(page));
    expect(policy["default-src"]).toEqual(["'none'"]);
    expect(policy["script-src"]).toEqual(["'self'"]);
    expect(policy["style-src"]).toEqual(["'self'"]);
    expect(policy["require-trusted-types-for"]).toEqual(["'script'"]);
    expect(policy["trusted-types"]).toEqual(["openpurchase"]);
    expect(csp(page)).not.toMatch(/google|apple|paypal|unsafe-/);
  });

  it("sends the exact strict header and permissions for a card frame", () => {
    const release = {
      __OP_WALLET_ORIGIN__: '"https://wallet.example.com"',
      __OP_WALLET_ENVIRONMENT__: '"production"',
      __OP_FONT_ORIGINS__: '["https://fonts.example.com"]',
      __OP_API_ORIGINS__: '{"snd":"https://sandbox.example.com","prd":"https://api.example.com"}',
      __OP_TELEMETRY_ENDPOINT__: '"https://otel.example.com/v1/traces"',
      __OP_ALLOW_LOCAL_API__: "false",
    };
    const { headers } = pageHeaders(release)["element.html"];
    expect(headers["Content-Security-Policy"]).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' https://fonts.example.com; img-src 'self' data:; connect-src https://sandbox.example.com https://api.example.com https://otel.example.com; frame-src https:; form-action https:; base-uri 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types openpurchase",
    );
    expect(headers["Permissions-Policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(self)",
    );
  });

  it("serves no page name from both sites", () => {
    const names = Object.keys(table);
    expect(new Set(names).size).toBe(names.length);
  });

  it("gives every page the common headers", () => {
    for (const { headers } of Object.values(table)) {
      expect(headers["Permissions-Policy"]).toContain("payment=(self");
      expect(headers["Cache-Control"]).toBeTruthy();
    }
  });

  it("delegates payment from the express frame to the wallet origin only, with no agent cluster of its own", () => {
    const { headers } = table["express.html"];
    expect(headers["Permissions-Policy"]).toMatch(/payment=\(self "[^"]+"\)$/);
    expect(headers["Origin-Agent-Cluster"]).toBeUndefined();
  });

  it("puts the Google Pay page in its own agent cluster", () => {
    expect(table["google-pay.html"].headers["Origin-Agent-Cluster"]).toBe("?1");
  });

  it("relaxes only the listed directives on the Google Pay page", () => {
    const policy = parse(csp("google-pay.html"));
    expect(policy).toEqual({
      "default-src": ["'none'"],
      "script-src": ["'self'", "https://pay.google.com"],
      "style-src": ["'self'", "'unsafe-inline'"],
      "img-src": ["'self'", "data:", "https://www.gstatic.com"],
      "connect-src": ["https://pay.google.com", "https://google.com", "https://www.google.com"],
      "frame-src": ["https://pay.google.com", "https://pay.sandbox.google.com"],
      "base-uri": ["'none'"],
      "object-src": ["'none'"],
      "form-action": ["'none'"],
      "frame-ancestors": [
        "https:",
        "http://localhost:*",
        "http://127.0.0.1:*",
        "https://localhost:*",
        "https://127.0.0.1:*",
      ],
    });
  });

  it("gives the Apple Pay page the strict policy and nothing else: no vendor host, no inline, no network", () => {
    const policy = parse(csp("apple-pay.html"));
    expect(policy).toEqual({
      "default-src": ["'none'"],
      "script-src": ["'self'"],
      "style-src": ["'self'"],
      "form-action": ["'none'"],
      "frame-ancestors": [
        "https:",
        "http://localhost:*",
        "http://127.0.0.1:*",
        "https://localhost:*",
        "https://127.0.0.1:*",
      ],
      "base-uri": ["'none'"],
      "object-src": ["'none'"],
      "require-trusted-types-for": ["'script'"],
      "trusted-types": ["openpurchase"],
    });
    expect(csp("apple-pay.html")).not.toMatch(/google|apple\.com|unsafe-/);
    expect(table["apple-pay.html"].headers["Origin-Agent-Cluster"]).toBe("?1");
    expect(table["apple-pay.html"].headers["Permissions-Policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(self)",
    );
  });

  it("allows a release Apple Pay page to be framed over https only", () => {
    const release = { ...sdkDefines("development"), __OP_ALLOW_LOCAL_API__: "false" };
    const policy = parse(pageHeaders(release)["apple-pay.html"].headers["Content-Security-Policy"]);
    expect(policy["frame-ancestors"]).toEqual(["https:"]);
  });

  it("allows a release Google Pay page to be framed over https only", () => {
    const release = { ...sdkDefines("development"), __OP_ALLOW_LOCAL_API__: "false" };
    const policy = parse(
      pageHeaders(release)["google-pay.html"].headers["Content-Security-Policy"],
    );
    expect(policy["frame-ancestors"]).toEqual(["https:"]);
  });

  describe("the PayPal page", () => {
    const local = [
      "http://localhost:*",
      "http://127.0.0.1:*",
      "https://localhost:*",
      "https://127.0.0.1:*",
    ];
    const strict = {
      "default-src": ["'none'"],
      "style-src": ["'self'"],
      "base-uri": ["'none'"],
      "object-src": ["'none'"],
      "form-action": ["'none'"],
      "require-trusted-types-for": ["'script'"],
    };
    const forBuild = (environment, extra = {}) => ({
      ...sdkDefines("development"),
      __OP_WALLET_ENVIRONMENT__: JSON.stringify(environment),
      ...extra,
    });
    const policyOf = (defines) =>
      parse(pageHeaders(defines)["paypal.html"].headers["Content-Security-Policy"]);

    it("relaxes only its own directives: PayPal's path, its host, two policy names, and no inline or FraudNet", () => {
      const host = "https://www.sandbox.paypal.com";
      expect(policyOf(forBuild("test"))).toEqual({
        ...strict,
        "script-src": ["'self'", `${host}/web-sdk/`],
        "img-src": ["'self'", "data:"],
        "connect-src": [host],
        "frame-src": [host],
        "frame-ancestors": ["https:", ...local],
        "trusted-types": ["openpurchase", "lit-html", "paypal-web-sdk"],
      });
      const header = csp("paypal.html");
      expect(header).not.toMatch(/unsafe-|c\.paypal\.com|paypalobjects|\*\.paypal/);
      expect(table["paypal.html"].headers["Origin-Agent-Cluster"]).toBe("?1");
      expect(table["paypal.html"].headers["Permissions-Policy"]).toBe(
        "camera=(), microphone=(), geolocation=(), payment=(self)",
      );
    });

    it("lists its build's PayPal host only: a live build never the sandbox, a sandbox build never the live host", () => {
      const live = JSON.stringify(
        policyOf(forBuild("production", { __OP_ALLOW_LOCAL_API__: "false" })),
      );
      expect(live).toContain("https://www.paypal.com/web-sdk/");
      expect(live).not.toContain("sandbox");
      const sandbox = JSON.stringify(policyOf(forBuild("test")));
      expect(sandbox).toContain("https://www.sandbox.paypal.com/web-sdk/");
      expect(sandbox).not.toMatch(/https:\/\/www\.paypal\.com/);
    });

    it.each(["production", "test"])(
      "allows the pinned script URL of a %s build, by its path and nothing wider",
      (environment) => {
        const url = paypalSdkUrl(environment);
        const sources = policyOf(forBuild(environment))["script-src"];
        const [path] = sources.filter((source) => source.startsWith("https://"));
        expect(path?.endsWith("/web-sdk/")).toBe(true);
        expect(url.startsWith(path)).toBe(true);
        expect(url).toMatch(/\/web-sdk\/v\d+\.\d+\.\d+\/core$/);
      },
    );

    it("is the only page that names PayPal or a Trusted Types policy of PayPal's", () => {
      for (const page of Object.keys(table).filter((name) => name !== "paypal.html")) {
        expect(csp(page)).not.toMatch(/paypal|lit-html/);
      }
    });
  });

  it("lets the express frame nest the wallet origin and nothing else", () => {
    const walletOrigin = JSON.parse(sdkDefines("development").__OP_WALLET_ORIGIN__);
    const policy = parse(csp("express.html"));
    expect(policy["frame-src"]).toEqual([walletOrigin]);
    expect(policy["form-action"]).toEqual(["'none'"]);
    expect(policy["connect-src"]).toBeUndefined();
    expect(table["express.html"].headers["Permissions-Policy"]).toContain(`"${walletOrigin}"`);
  });

  it("adds local origins only to development card frames", () => {
    const release = {
      ...sdkDefines("development"),
      __OP_ALLOW_LOCAL_API__: "false",
    };
    expect(csp("element.html")).toContain("http://localhost:*");
    expect(parse(csp("element.html"))["connect-src"]).toContain("https://localhost:*");
    expect(pageHeaders(release)["element.html"].headers["Content-Security-Policy"]).not.toContain(
      "localhost",
    );
  });
});

// The page table is the one list of pages; everything else that names a page is read from it or must agree with it.
describe("the page list", () => {
  const sdkPages = pagesOf(SDK_SITE).sort();
  const walletPages = pagesOf(WALLET_SITE).sort();

  it("is what the headers table declares", () => {
    expect(sdkPages.map((page) => `${page}.html`)).toEqual(SDK_PAGES.sort());
    expect(walletPages.map((page) => `${page}.html`)).toEqual(WALLET_PAGES.sort());
  });

  it("is the set of pages in src/html", () => {
    const files = readdirSync(join(app, "src/html")).filter((name) => name.endsWith(".html"));
    expect(files.sort()).toEqual(
      [...sdkPages, ...walletPages].sort().map((page) => `${page}.html`),
    );
  });

  it("is what the express frame's wallet table runs", () => {
    expect(WALLET_RUNTIMES.map(({ runtime }) => runtime).sort()).toEqual(walletPages);
  });

  it("is what the two Vite builds take as inputs", () => {
    expect(inputsOf(frames)).toEqual(sdkPages);
    expect(inputsOf(wallet)).toEqual(walletPages);
  });

  it("is what the size budgets in package.json name", () => {
    const { frameBudgets, walletBudgets } = readJson("package.json");
    expect(Object.keys(frameBudgets).sort()).toEqual(sdkPages);
    expect(Object.keys(walletBudgets).sort()).toEqual(walletPages);
  });

  it("has chunk sentinels for every page but the controller, which carries the controller-only code", () => {
    expect(Object.keys(PAGE_SENTINELS).sort()).toEqual(
      sdkPages.filter((page) => page !== "controller").map((page) => `${page}.html`),
    );
    expect(Object.keys(WALLET_PAGE_SENTINELS).sort()).toEqual(
      walletPages.map((page) => `${page}.html`),
    );
  });

  it.each([...sdkPages, ...walletPages])(
    "%s has a page whose entry script is a knip entry",
    (page) => {
      const html = readFileSync(join(app, "src/html", `${page}.html`), "utf8");
      const entry = /<script type="module" src="\.\.\/([^"]+)"/.exec(html)?.[1];
      expect(entry).toBeDefined();
      const knip = JSON.parse(readFileSync(join(app, "../../knip.json"), "utf8"));
      expect(knip.workspaces["apps/sdk"].entry).toContain(`src/${entry}`);
    },
  );
});

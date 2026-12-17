// The per-page header table: strict everywhere except the declared wallet vendor page.
import { describe, expect, it } from "vitest";

import { sdkDefines } from "../build-config.js";
import { pageHeaders, SDK_SITE, WALLET_SITE } from "./page-headers.js";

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
    expect(WALLET_PAGES.sort()).toEqual(["apple-pay.html", "google-pay.html"]);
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

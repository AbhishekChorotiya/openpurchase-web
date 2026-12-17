// The dev servers' header plugin: each server sends the declared headers for its own pages only.
import { describe, expect, it } from "vitest";

import { sdkDefines } from "../build-config.js";
import { pageHeaders, SDK_SITE, WALLET_SITE } from "./page-headers.js";
import { pageHeadersPlugin } from "./page-headers-plugin.js";

const defines = sdkDefines("development");
const table = pageHeaders(defines);

// Runs one request through the plugin's middleware and returns the headers it set.
function respond(site, url) {
  let middleware;
  pageHeadersPlugin(site, defines).configurePreviewServer({
    middlewares: { use: (handler) => (middleware = handler) },
  });
  const headers = {};
  let nextCalls = 0;
  middleware(
    { url },
    { setHeader: (name, value) => (headers[name] = value) },
    () => (nextCalls += 1),
  );
  return { headers, nextCalls };
}

describe("pageHeadersPlugin", () => {
  it("sends a page's declared headers, uncached, from the server of its origin", () => {
    const { headers, nextCalls } = respond(SDK_SITE, "/v1.0.0/element.html?x=1");
    expect(headers).toEqual({ ...table["element.html"].headers, "Cache-Control": "no-store" });
    expect(nextCalls).toBe(1);
  });

  it("serves the wallet pages' headers only from the wallet server", () => {
    expect(respond(WALLET_SITE, "/v1.0.0/google-pay.html").headers).toMatchObject({
      "Content-Security-Policy": table["google-pay.html"].headers["Content-Security-Policy"],
    });
    expect(respond(SDK_SITE, "/v1.0.0/google-pay.html").headers).toEqual({});
    expect(respond(WALLET_SITE, "/v1.0.0/element.html").headers).toEqual({});
  });

  it("leaves other files alone and still passes the request on", () => {
    const { headers, nextCalls } = respond(SDK_SITE, "/v1.0.0/openpurchase.js");
    expect(headers).toEqual({});
    expect(nextCalls).toBe(1);
  });
});

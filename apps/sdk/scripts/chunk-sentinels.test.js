// The sentinel table names the same pages as the page table (headers/page-headers.js).
import { describe, expect, it } from "vitest";

import { pagesOf, SDK_SITE, WALLET_SITE } from "../headers/page-headers.js";
import { PAGE_SENTINELS, WALLET_PAGE_SENTINELS } from "./chunk-sentinels.js";

describe("the page list", () => {
  const htmlOf = (site) =>
    pagesOf(site)
      .sort()
      .map((page) => `${page}.html`);

  it("has chunk sentinels for every page", () => {
    expect(Object.keys(PAGE_SENTINELS).sort()).toEqual(htmlOf(SDK_SITE));
    expect(Object.keys(WALLET_PAGE_SENTINELS).sort()).toEqual(htmlOf(WALLET_SITE));
  });
});

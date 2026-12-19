// The Safari gate against real user agent strings.
import { describe, expect, it } from "vitest";

import { isSupportedSafari, safariMajor } from "./apple-browser-gate.js";

const AGENTS = {
  "Safari 16 on a Mac":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15",
  "Safari 17 on a Mac":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  "Safari 18 on an iPhone":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Safari 26 on an iPad asking for the desktop site":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  "Chrome on a Mac":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Edge on Windows":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
  "Firefox on a Mac":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0",
  "Chrome on an iPhone":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1",
  "an in-app web view with no Safari token":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
} as const;

describe("safariMajor", () => {
  it.each([
    ["Safari 16 on a Mac", 16],
    ["Safari 17 on a Mac", 17],
    ["Safari 18 on an iPhone", 18],
    ["Safari 26 on an iPad asking for the desktop site", 26],
  ] as const)("reads the version of %s", (name, major) => {
    expect(safariMajor(AGENTS[name])).toBe(major);
  });

  it.each([
    "Chrome on a Mac",
    "Edge on Windows",
    "Firefox on a Mac",
    "Chrome on an iPhone",
    "an in-app web view with no Safari token",
  ] as const)("knows %s is not Safari", (name) => {
    expect(safariMajor(AGENTS[name])).toBeUndefined();
  });
});

describe("isSupportedSafari", () => {
  it("accepts Safari 17 and later only", () => {
    expect(isSupportedSafari(AGENTS["Safari 16 on a Mac"])).toBe(false);
    expect(isSupportedSafari(AGENTS["Safari 17 on a Mac"])).toBe(true);
    expect(isSupportedSafari(AGENTS["Safari 18 on an iPhone"])).toBe(true);
    expect(isSupportedSafari(AGENTS["Safari 26 on an iPad asking for the desktop site"])).toBe(
      true,
    );
    expect(isSupportedSafari(AGENTS["Chrome on a Mac"])).toBe(false);
    expect(isSupportedSafari("")).toBe(false);
  });
});

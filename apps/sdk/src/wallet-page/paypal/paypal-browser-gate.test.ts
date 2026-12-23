import { describe, expect, it } from "vitest";

import { isPaypalBrowserAllowed, readPaypalBrowser } from "./paypal-browser-gate.js";

const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const DESKTOP_FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0";
const DESKTOP_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const DESKTOP_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";

describe("the PayPal browser gate", () => {
  it.each([
    ["iOS Safari", IOS_SAFARI],
    ["iOS Chrome", IOS_CHROME],
    ["Android Chrome", ANDROID_CHROME],
    ["desktop Chrome", DESKTOP_CHROME],
    ["desktop Firefox", DESKTOP_FIREFOX],
    ["desktop Safari", DESKTOP_SAFARI],
    ["desktop Edge", DESKTOP_EDGE],
  ])("allows %s", (...[, userAgent]) => {
    expect(isPaypalBrowserAllowed({ userAgent, isStandalone: false })).toBe(true);
  });

  it.each([
    [
      "Facebook (iOS)",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0.0.0.0]",
    ],
    ["Facebook (Android)", `${ANDROID_CHROME} [FB_IAB/FB4A;FBAV/460.0.0.0.0]`],
    ["Instagram", `${IOS_SAFARI} Instagram 330.0.0.0.0`],
    ["Line", `${ANDROID_CHROME} Line/14.0.0`],
    ["Pinterest", `${IOS_SAFARI} [Pinterest/iOS]`],
    ["TikTok", `${ANDROID_CHROME} musical_ly_2023 TikTok`],
    ["QQ", `${ANDROID_CHROME} QQ/9.0.0`],
    [
      "Android web view",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36",
    ],
    [
      "iOS web view (no Safari token)",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    ],
    [
      "Firefox iOS",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15",
    ],
    ["Firefox Android", "Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0"],
    [
      "Google app iOS",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/320.0.0 Mobile/15E148 Safari/604.1",
    ],
    [
      "Opera Mini",
      "Opera/9.80 (Android; Opera Mini/36.2.2254/119.132; U; en) Presto/2.12.423 Version/12.16",
    ],
  ])("hides PayPal in %s", (...[, userAgent]) => {
    expect(isPaypalBrowserAllowed({ userAgent, isStandalone: false })).toBe(false);
  });

  it("hides PayPal in a standalone home-screen web app, in any browser", () => {
    expect(isPaypalBrowserAllowed({ userAgent: IOS_SAFARI, isStandalone: true })).toBe(false);
    expect(isPaypalBrowserAllowed({ userAgent: DESKTOP_CHROME, isStandalone: true })).toBe(false);
  });

  describe("reading the window", () => {
    const fakeWindow = (isStandaloneDisplay: boolean, navigator: { standalone?: boolean }) => ({
      navigator: { userAgent: "UA", ...navigator },
      matchMedia: (query: string) => ({
        matches: isStandaloneDisplay && query.includes("standalone"),
      }),
    });

    it("is standalone by the display mode or by navigator.standalone", () => {
      expect(readPaypalBrowser(fakeWindow(false, {}))).toEqual({
        userAgent: "UA",
        isStandalone: false,
      });
      expect(readPaypalBrowser(fakeWindow(true, {})).isStandalone).toBe(true);
      expect(readPaypalBrowser(fakeWindow(false, { standalone: true })).isStandalone).toBe(true);
      expect(readPaypalBrowser(fakeWindow(false, { standalone: false })).isStandalone).toBe(false);
    });
  });
});

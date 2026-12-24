// The browser gate of PayPal, kept in this one file (like the Safari gate of Apple Pay: a product rule, doc 04 §10); its wallet
// page applies it, and the loader asks it to know which wallets to hold room for. PayPal's button opens a
// popup, and its `auto` mode falls back to an iframe modal that cannot log a customer in where third-party cookies are cut. Stripe's
// express checkout hides PayPal in exactly the browsers listed here (its `unsupported_browser` check: web views and in-app browsers,
// Firefox on iOS, the Google app on iOS, standalone home-screen web apps), and PayPal's own v6 `supportsPopups` rejects the same web
// view classes (research/paypal/final-challenge.md, section C1/C8). Firefox on Android is added the way Stripe does. This is a launch
// default: relax an entry only with a real-device run that completes a PayPal login there (doc 22). Only the verdict leaves this
// file, never the user agent string. A user agent is spoofable and this gate is not a security control: it only hides a button.

// In-app browsers, by the token each app puts in its user agent: Facebook (FBAN, FBAV, FB_IAB), Instagram, Line, Pinterest, TikTok
// (musical_ly, TikTok, Bytedance), QQ, and the Android web view marker `; wv)`.
const IN_APP =
  /FBAN|FBAV|FB_IAB|Instagram|Line\/|Pinterest|musical_ly|TikTok|Bytedance|QQ\/|; wv\)/;
// Firefox on iOS, the Google app on iOS, Opera Mini.
const OTHER_UNSUPPORTED = /FxiOS\/|GSA\/|Opera Mini/;
const IOS = /iPhone|iPad|iPod/;

export interface PaypalBrowser {
  readonly userAgent: string;
  /** A home-screen web app: no browser chrome, so no popup. */
  readonly isStandalone: boolean;
}

/** What the page's window says about the browser (`navigator.standalone` is Safari's own, so it is not in the DOM typings). */
export function readPaypalBrowser(pageWindow: {
  readonly navigator: { readonly userAgent: string; readonly standalone?: unknown };
  matchMedia(query: string): { readonly matches: boolean };
}): PaypalBrowser {
  return {
    userAgent: pageWindow.navigator.userAgent,
    isStandalone:
      pageWindow.matchMedia("(display-mode: standalone)").matches ||
      pageWindow.navigator.standalone === true,
  };
}

/** Whether PayPal may be shown in this browser: false in every browser class named above. */
export function isPaypalBrowserAllowed({ userAgent, isStandalone }: PaypalBrowser): boolean {
  if (isStandalone) return false;
  if (IN_APP.test(userAgent) || OTHER_UNSUPPORTED.test(userAgent)) return false;
  // An iOS web view has no `Safari/` token (Safari, Chrome and Edge on iOS all have it).
  if (IOS.test(userAgent) && !userAgent.includes("Safari/")) return false;
  return !(userAgent.includes("Android") && userAgent.includes("Firefox/"));
}

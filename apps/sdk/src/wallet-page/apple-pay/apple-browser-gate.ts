// The browser gate of the Apple Pay page, kept in this one file (a product rule, doc 04 §10). Before Safari 17 a cross-origin frame cannot create an
// `ApplePaySession`, and nothing short of constructing one (which needs a click) tells, so the page asks the user agent. Only the
// verdict leaves this page, never the user agent string.
const MIN_SAFARI = 17;

// Browsers that carry `Safari/` and `Version/` in their user agent without being Safari. An in-app web view has no `Safari/`
// token and is excluded the same way: the safe side.
const OTHER_BROWSERS = /Chrome\/|Chromium\/|CriOS\/|FxiOS\/|EdgiOS\/|Edg\/|OPR\/|Android/;

/** The major version of Safari that sent this user agent; undefined for any other browser. */
export function safariMajor(userAgent: string): number | undefined {
  if (!userAgent.includes("Safari/") || OTHER_BROWSERS.test(userAgent)) return undefined;
  const match = /Version\/(\d+)/.exec(userAgent);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

export const isSupportedSafari = (userAgent: string): boolean =>
  (safariMajor(userAgent) ?? 0) >= MIN_SAFARI;

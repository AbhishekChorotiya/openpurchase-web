// The one table of response headers per served page (doc 09 §5). The CDN rules and the dev servers both read it.
// A page that needs a relaxed policy gets its own declared entry here; no page is relaxed anywhere else.

// `site` says which origin serves the page: the SDK origin (card frames, no vendor code) or the wallet origin (vendor code, no card data).
const SDK_SITE = "sdk";
const WALLET_SITE = "wallet";

const directives = (list) => list.join("; ");

// The origin that serves each header policy.
const POLICY_SITES = {
  cardFrame: SDK_SITE,
  expressFrame: SDK_SITE,
  googlePay: WALLET_SITE,
  applePay: WALLET_SITE,
  paypal: WALLET_SITE,
};

// Every page the two origins serve, and the header policy each gets. This is the one list of pages: the Vite builds, the size and chunk
// checks and the budgets in package.json read their page names from here (a test keeps them in step).
const PAGE_POLICIES = {
  controller: "cardFrame",
  element: "cardFrame",
  form: "cardFrame",
  payment: "cardFrame",
  overlay: "cardFrame",
  express: "expressFrame",
  "google-pay": "googlePay",
  "apple-pay": "applePay",
  paypal: "paypal",
};

/** The page names (without `.html`) served from `site`. */
export const pagesOf = (site) =>
  Object.entries(PAGE_POLICIES)
    .filter(([, policy]) => POLICY_SITES[policy] === site)
    .map(([name]) => name);

export function pageHeaders(defines) {
  const walletOrigin = JSON.parse(defines.__OP_WALLET_ORIGIN__);
  // SECURITY: PayPal's host is the build's: a sandbox build lists the sandbox host only, a live build the live host only.
  const paypalHost =
    JSON.parse(defines.__OP_WALLET_ENVIRONMENT__) === "production"
      ? "https://www.paypal.com"
      : "https://www.sandbox.paypal.com";
  const fontOrigins = JSON.parse(defines.__OP_FONT_ORIGINS__);
  const apiOrigins = Object.values(JSON.parse(defines.__OP_API_ORIGINS__));
  const telemetry = JSON.parse(defines.__OP_TELEMETRY_ENDPOINT__);
  // Only development builds accept a local `apiBaseUrl` (the playground mock backend), over http or the HTTPS dev mode.
  const local = JSON.parse(defines.__OP_ALLOW_LOCAL_API__)
    ? ["http://localhost:*", "http://127.0.0.1:*", "https://localhost:*", "https://127.0.0.1:*"]
    : [];

  const common = {
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    // The bytes of a version never change; the headers may, so the page is not cached for long.
    "Cache-Control": "public, max-age=300",
  };

  // `scripts` and `policies` are a page's declared additions: script sources beyond its own origin, and Trusted Types policy names its
  // vendor's script creates.
  const strictPolicy = (overrides, { scripts = [], policies = [] } = {}) => [
    "default-src 'none'",
    `script-src ${["'self'", ...scripts].join(" ")}`,
    "style-src 'self'",
    ...overrides,
    "base-uri 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    `trusted-types ${["openpurchase", ...policies].join(" ")}`,
  ];

  // Frames that hold or sit beside card data. ACS, 3DS and connector pages are arbitrary https origins.
  const cardFrame = {
    site: POLICY_SITES.cardFrame,
    headers: {
      ...common,
      "Content-Security-Policy": directives(
        strictPolicy([
          `font-src 'self' ${fontOrigins.join(" ")}`,
          "img-src 'self' data:",
          `connect-src ${[...apiOrigins, ...(telemetry ? [new URL(telemetry).origin] : []), ...local].join(" ")}`,
          `frame-src ${["https:", ...local].join(" ")}`,
          `form-action ${["https:", ...local].join(" ")}`,
        ]),
      ),
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
    },
  };

  // Our own page that nests the wallet vendor page: no card data, no network, one child origin.
  const expressFrame = {
    site: POLICY_SITES.expressFrame,
    headers: {
      ...common,
      "Content-Security-Policy": directives(
        strictPolicy(["img-src 'self' data:", `frame-src ${walletOrigin}`, "form-action 'none'"]),
      ),
      "Permissions-Policy": `camera=(), microphone=(), geolocation=(), payment=(self "${walletOrigin}")`,
    },
  };

  // Google's script and styles need these hosts and `'unsafe-inline'` styles; Trusted Types are not required.
  // Its own agent cluster: nothing else runs on the wallet origin. The SDK-origin frames stay without it: with it on `controller.html` Chromium stops delivering mouse input to the merchant page (doc 19 §4).
  const googlePay = {
    site: POLICY_SITES.googlePay,
    headers: {
      ...common,
      "Origin-Agent-Cluster": "?1",
      "Content-Security-Policy": directives([
        "default-src 'none'",
        "script-src 'self' https://pay.google.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https://www.gstatic.com",
        "connect-src https://pay.google.com https://google.com https://www.google.com",
        "frame-src https://pay.google.com https://pay.sandbox.google.com",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'none'",
        // SECURITY: `frame-ancestors` is checked against every ancestor, the merchant page included, so it cannot name the SDK origin alone
        // (the browser blocks the page: measured in Chromium). The page itself pins its parent to the SDK origin in code (start-wallet-page.ts).
        `frame-ancestors ${["https:", ...local].join(" ")}`,
      ]),
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
    },
  };

  // Apple Pay runs in Safari itself: no vendor script, style, image or request, so the policy is the strict one plus the frame
  // ancestors (the page nests under the express frame, below the merchant's page, and `frame-ancestors` checks every ancestor).
  // Payment and merchant validation travel over link C, so there is no `connect-src` either.
  const applePay = {
    site: POLICY_SITES.applePay,
    headers: {
      ...common,
      "Origin-Agent-Cluster": "?1",
      "Content-Security-Policy": directives(
        strictPolicy(["form-action 'none'", `frame-ancestors ${["https:", ...local].join(" ")}`]),
      ),
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
    },
  };

  // PayPal's v6 script needs no inline script or style and works under Trusted Types, so the policy is the strict one plus: its web-sdk path
  // (the path only: any other script PayPal's host serves stays blocked), its host for the frames and requests the SDK makes, and the two
  // policy names its script creates (named permissions, not restrictions on what its code may do). FraudNet's host (`c.paypal.com`) is not allowed.
  const paypal = {
    site: POLICY_SITES.paypal,
    headers: {
      ...common,
      "Origin-Agent-Cluster": "?1",
      "Content-Security-Policy": directives(
        strictPolicy(
          [
            "img-src 'self' data:",
            `connect-src ${paypalHost}`,
            `frame-src ${paypalHost}`,
            "form-action 'none'",
            `frame-ancestors ${["https:", ...local].join(" ")}`,
          ],
          { scripts: [`${paypalHost}/web-sdk/`], policies: ["lit-html", "paypal-web-sdk"] },
        ),
      ),
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
    },
  };

  const byPolicy = { cardFrame, expressFrame, googlePay, applePay, paypal };
  return Object.fromEntries(
    Object.entries(PAGE_POLICIES).map(([name, policy]) => [`${name}.html`, byPolicy[policy]]),
  );
}

export { SDK_SITE, WALLET_SITE };

// The strings each built page's JavaScript graph must not contain (read by check-chunks.js; tests compare its page names with the page table).
// Each one must also be built into a page that may carry it, or check-chunks.js fails: a ban on a string no build holds proves nothing.

// Message types of the forms RPC, and keys of the forms catalog (en.forms.json); none may reach a frame runtime.
const CONTROLLER_ONLY = [
  "form.schema",
  "form.validate",
  "billing.address.first_name",
  "billing.address.line1",
  "shipping.address.zip",
];
// Message types of the form frame's link; only the controller and the form frame may carry them.
const FORM_ONLY = ["form.project", "form.collect", "form.errors", "form.stale"];

// Message types of the payment frame's links; only the controller, the loader and the payment frame may carry them.
const PAYMENT_LINK_ONLY = [
  "payment.collect",
  "payment.errors",
  "payment.settled",
  "payment.stale",
  "payment.view",
  "payment.changed",
  "element.collapse",
];
// Strings that only the React Aria tabs, disclosure and radio modules carry (the `payment-aria` chunk group in
// vite.frames.config.js): the payment frame's, and they must not reach `ui`, which the other visible frames load.
const PAYMENT_ARIA_ONLY = ["tablist", "tabpanel", "DisclosureGroup"];
const PAYMENT_ONLY = [...PAYMENT_LINK_ONLY, ...PAYMENT_ARIA_ONLY];

// Each wallet page's own strings, one table row per page: the vendor's strings (only the wallet pages may carry them: not the loader,
// the controller or any frame of the SDK origin) and the link C requests only that wallet makes. A page may carry its own row and
// no other page's. A wallet page is added here once; every list below derives from it.
const WALLETS = {
  "google-pay": { vendor: ["PaymentsClient", "pay.google.com"], link: [] },
  "apple-pay": { vendor: ["ApplePaySession"], link: ["wallet.validate"] },
  paypal: {
    vendor: ["paypal.com", "paypal-button", "createPayPalOneTimePaymentSession"],
    link: ["wallet.order"],
  },
};
const ownOf = ({ vendor, link }) => [...vendor, ...link];
export const WALLET_VENDOR_ONLY = Object.values(WALLETS).flatMap(({ vendor }) => vendor);
// Link C's messages (authorization, validation, click, enabled, stale, failed): the controller and the wallet page carry them. The express frame hands link C over
// and never parses it, and no card frame has any use for it.
const WALLET_LINK_ONLY = [
  "wallet.authorize",
  "wallet.validate",
  "wallet.click",
  "wallet.order",
  "wallet.enabled",
  "wallet.stale",
  "wallet.failed",
];
// Controller and credential code: the express frame and the wallet pages never hold or ask for any of it.
const SESSION_ONLY = [
  "session.init",
  "session.tokenize",
  "payment.retrieve",
  "frame.expect",
  "navigate.request",
];
const CREDENTIALS = ["clientSecret", "publishableKey"];
// React and the appearance compiler (the `ui` and `ui-theme` chunk groups in vite.frames.config.js): the visible frames' only. The controller
// renders nothing, so a helper it shares with one of those chunks must not make it load the chunk.
const VISIBLE_FRAME_ONLY = ["react-dom", "op.theme"];
// What a frame with card inputs or an appearance holds: the express frame and the wallet pages have neither.
const CARD_ONLY = ["secure_input.collect", ...VISIBLE_FRAME_ONLY];

// The strings each frame page's graph must not contain.
export const PAGE_SENTINELS = {
  "controller.html": VISIBLE_FRAME_ONLY,
  "element.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "overlay.html": [...CONTROLLER_ONLY, ...FORM_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "form.html": [...CONTROLLER_ONLY, ...PAYMENT_ONLY, ...WALLET_LINK_ONLY],
  "payment.html": [...CONTROLLER_ONLY, ...WALLET_LINK_ONLY],
  // On the SDK origin, framing the wallet page: no card, controller or credential code, and no link C message.
  "express.html": [
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...WALLET_LINK_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
};
// The wallet pages: vendor code only, on the wallet origin, beside none of the SDK origin's code, and none of another wallet's.
const WALLET_PAGE_BASE = [
  ...CONTROLLER_ONLY,
  ...FORM_ONLY,
  ...PAYMENT_ONLY,
  ...SESSION_ONLY,
  ...CREDENTIALS,
  ...CARD_ONLY,
];
export const WALLET_PAGE_SENTINELS = Object.fromEntries(
  Object.keys(WALLETS).map((page) => [
    `${page}.html`,
    [
      ...Object.entries(WALLETS)
        .filter(([other]) => other !== page)
        .flatMap(([, own]) => ownOf(own)),
      ...WALLET_PAGE_BASE,
    ],
  ]),
);

// The strings each built page's JavaScript graph must not contain (read by check-chunks.js; tests compare its page names with the page table).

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

// Vendor strings; only the wallet pages may carry them: not the loader, the controller or any frame of the SDK origin.
// Each vendor's strings are also kept off the other vendors' pages.
const GOOGLE_ONLY = ["google.payments.api", "pay.google.com"];
const APPLE_ONLY = ["ApplePaySession"];
const PAYPAL_ONLY = ["paypal.com", "paypal-button", "createPayPalOneTimePaymentSession"];
export const WALLET_VENDOR_ONLY = [...GOOGLE_ONLY, ...APPLE_ONLY, ...PAYPAL_ONLY];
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
const SESSION_ONLY = ["session.init", "payment.retrieve", "frame.expect", "navigate.request"];
const CREDENTIALS = ["clientSecret", "publishableKey"];
const CARD_ONLY = ["secure_input.collect", "react-dom"];

// The strings each frame page's graph must not contain.
export const PAGE_SENTINELS = {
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
// The wallet pages: vendor code only, on the wallet origin, beside none of the SDK origin's code.
export const WALLET_PAGE_SENTINELS = {
  "google-pay.html": [
    ...APPLE_ONLY,
    ...PAYPAL_ONLY,
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
  "apple-pay.html": [
    ...GOOGLE_ONLY,
    ...PAYPAL_ONLY,
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
  "paypal.html": [
    ...GOOGLE_ONLY,
    ...APPLE_ONLY,
    ...CONTROLLER_ONLY,
    ...FORM_ONLY,
    ...PAYMENT_ONLY,
    ...SESSION_ONLY,
    ...CREDENTIALS,
    ...CARD_ONLY,
  ],
};

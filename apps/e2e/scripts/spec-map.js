// The one table that says which e2e specs a source area can break (doc 18 §4, ADR-060). `scripts/affected-plan.js` reads it; the
// test next to it fails when a spec or a source folder is not in it. An entry is a path prefix (a folder ends in "/"; the longest
// prefix wins). The value is `FULL` (a change here runs every spec) or the spec files the area can break; an empty list means no
// browser spec can break (types, tests, stories, tooling that static checks cover).
export const FULL = "full";

const PAYMENT_ELEMENT = [
  "cross-site.spec.ts",
  "focus-recovery.spec.ts",
  "frame-links.spec.ts",
  "payment-element-a11y.spec.ts",
  "payment-element-address.spec.ts",
  "payment-element-consent.spec.ts",
  "payment-element-layouts.spec.ts",
  "payment-element-methods.spec.ts",
  "payment-element-pii.spec.ts",
  "payment-element-revalidation.spec.ts",
  "payment-element-saved.spec.ts",
];
const FORMS = [
  "address-element.spec.ts",
  "frame-links.spec.ts",
  "headless-forms.spec.ts",
  "mock-billing.spec.ts",
  "payment-element-address.spec.ts",
  "payment-element-methods.spec.ts",
];
const NEXT_ACTIONS = [
  "cross-site.spec.ts",
  "frame-links.spec.ts",
  "handle-next-action.spec.ts",
  "playground.spec.ts",
  "payment-element-layouts.spec.ts",
  "payment-element-methods.spec.ts",
];
// Tokenizing in a v2 payment-method session: the card elements it mounts, and the mock's session routes it calls.
const TOKENIZE = ["mock-pm-session.spec.ts", "tokenize.spec.ts"];
const WALLET_PAGES = [
  "cross-site.spec.ts",
  "express-apple-pay.spec.ts",
  "express-checkout.spec.ts",
  "express-google-pay-events.spec.ts",
  "express-google-pay.spec.ts",
  "express-hostile-merchant.spec.ts",
  "express-payment-element.spec.ts",
  "express-paypal.spec.ts",
  "popup-activation.spec.ts",
];
const TRANSLATED = [
  "address-element.spec.ts",
  "payment-element-a11y.spec.ts",
  "payment-element-consent.spec.ts",
];
const EXAMPLES = ["nextjs.spec.ts", "vite.spec.ts"];

export const specMap = {
  "apps/e2e/": FULL,
  "apps/e2e/scripts/": [],
  "apps/e2e/scripts/spec-map.js": FULL,
  "apps/e2e/specs/": FULL,
  "apps/e2e/support/": FULL,
  "apps/playground/": FULL,
  "apps/sdk/": FULL,
  "apps/sdk/.storybook/": [],
  "apps/sdk/headers/": FULL,
  "apps/sdk/scripts/": FULL,
  "apps/sdk/build-config": FULL,
  "apps/sdk/src/": FULL,
  "apps/sdk/src/ambient/": [],
  "apps/sdk/src/controller/": FULL,
  "apps/sdk/src/element/": [
    "cross-site.spec.ts",
    "element-update.spec.ts",
    "frame-links.spec.ts",
    "payment-element-pii.spec.ts",
    "playground.spec.ts",
    "session-events.spec.ts",
    ...TOKENIZE,
  ],
  "apps/sdk/src/express/": WALLET_PAGES,
  "apps/sdk/src/form/": FORMS,
  "apps/sdk/src/html/": FULL,
  "apps/sdk/src/loader/": FULL,
  "apps/sdk/src/overlay/": NEXT_ACTIONS,
  "apps/sdk/src/payment/": [...PAYMENT_ELEMENT, "express-payment-element.spec.ts", ...EXAMPLES],
  "apps/sdk/src/shared/": FULL,
  "apps/sdk/src/shared/a11y/": FULL,
  "apps/sdk/src/shared/card-inputs/": FULL,
  "apps/sdk/src/shared/form-render/": FULL,
  "apps/sdk/src/shared/frame/": FULL,
  "apps/sdk/src/shared/host-link/": FULL,
  "apps/sdk/src/shared/i18n/": FULL,
  "apps/sdk/src/shared/locales/": FULL,
  "apps/sdk/src/shared/protocol/": FULL,
  "apps/sdk/src/shared/styles/": [
    "payment-element-a11y.spec.ts",
    "payment-element-layouts.spec.ts",
    "playground.spec.ts",
  ],
  "apps/sdk/src/shared/theme/": FULL,
  "apps/sdk/src/shared/ui/": FULL,
  "apps/sdk/src/shared/url/": FULL,
  "apps/sdk/src/shared/wallets/": FULL,
  "apps/sdk/src/shared/workarounds/": FULL,
  "apps/sdk/src/wallet-page/": WALLET_PAGES,
  "core/packages/assets/": FULL,
  "core/packages/assets/locales/": TRANSLATED,
  "core/packages/core/": FULL,
  "core/packages/core/scripts/": FULL,
  "core/packages/core/src/": FULL,
  "core/packages/core/src/api/": FULL,
  "core/packages/core/src/domain/": FULL,
  "core/packages/core/src/errors/": FULL,
  "core/packages/core/src/field-config/": FULL,
  "core/packages/core/src/forms/": FULL,
  "core/packages/core/src/lib/": FULL,
  "core/packages/core/src/ports/": FULL,
  "core/packages/core/src/public/": FULL,
  "core/packages/core/src/runtime/": FULL,
  "core/packages/core/src/session/": FULL,
  "core/packages/core/src/telemetry/": FULL,
  "core/packages/wire/": FULL,
  "core/tooling/": FULL,
  "examples/nextjs/": ["nextjs.spec.ts"],
  "examples/vite/": ["vite.spec.ts"],
  "packages/js/": FULL,
  "packages/react/": EXAMPLES,
};

/** Folders whose every direct subfolder needs its own entry above, so a new source folder cannot slip in unmapped. */
export const folderLevels = [
  "apps/",
  "apps/e2e/",
  "apps/sdk/",
  "apps/sdk/src/",
  "apps/sdk/src/shared/",
  "core/packages/",
  "core/packages/core/",
  "core/packages/core/src/",
  "examples/",
  "packages/",
];

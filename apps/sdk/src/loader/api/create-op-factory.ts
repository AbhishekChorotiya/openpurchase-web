// Implements window.OpenPurchase(): validates input and returns the merchant-facing OpenPurchase instance.
import { type OpenPurchase, type OpFactory, IntegrationError } from "@openpurchase/core/public";

import { canonicalLocales } from "../../shared/locales/locale.js";
import { preconnect } from "../frames/preconnect.js";
import { parseOpOptions } from "../options/op-options.js";
import { parsePublishableKey } from "../options/publishable-key.js";
import { initPaymentMethodSession } from "./payment-method-session-proxy.js";
import { initPaymentSession } from "./payment-session-proxy.js";
import { retrievePayment } from "./retrieve-payment.js";
import type { WalletsExtension } from "./wallets-extension.js";

export const createOpFactory =
  (wallets: WalletsExtension): OpFactory =>
  (publishableKey, options) => {
    if (!window.isSecureContext) {
      throw new IntegrationError(
        "insecure_context",
        "OpenPurchase(): the page must be served over https.",
      );
    }
    const environment = parsePublishableKey(publishableKey);
    const { apiBaseUrl, locale } = parseOpOptions(options);
    const apiOrigin = apiBaseUrl ? new URL(apiBaseUrl).origin : __OP_API_ORIGINS__[environment];

    preconnect(__OP_SDK_ORIGIN__, { isAnonymous: false });
    preconnect(apiOrigin, { isAnonymous: true });

    const page = {
      publishableKey,
      apiBaseUrl: apiOrigin,
      // The backend gets the first valid tag the customer asked for, even if no catalog serves it (for `unified_message`).
      locale: canonicalLocales([locale, ...navigator.languages])[0] ?? "en",
      requestedLocale: locale,
    };
    const op: OpenPurchase = {
      version: __OP_VERSION__,
      initPaymentSession: (sessionOptions) => initPaymentSession(page, sessionOptions, wallets),
      initPaymentMethodSession: (sessionOptions) => initPaymentMethodSession(page, sessionOptions),
      retrievePayment: (retrieveOptions) => retrievePayment(page, retrieveOptions),
    };
    return Object.freeze(op);
  };

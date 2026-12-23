// The one door into the wallet code: the composition root calls it once and hands the result to the loader.
import { IntegrationError } from "@openpurchase/core/public";

import type { WalletsExtension } from "../api/wallets-extension.js";
import { createExpressElement } from "./express-element.js";
import { parseExpressOptions } from "./express-options.js";
import { createPaymentElement } from "./payment-element.js";

export function installWallets(): WalletsExtension {
  return {
    createExpress(dependencies, options) {
      const parsed = parseExpressOptions(options ?? {});
      if (parsed === undefined) {
        throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
      }
      return createExpressElement(dependencies, parsed);
    },
    createPayment: createPaymentElement,
  };
}

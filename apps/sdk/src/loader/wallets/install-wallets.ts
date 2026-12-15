// The one door into the wallet code: the composition root calls it once and hands the result to the loader.
import { IntegrationError } from "@openpurchase/core/public";

import type { WalletsExtension } from "../api/wallets-extension.js";
import { createExpressElement } from "./express-element.js";
import { parseExpressOptions } from "./express-options.js";

/** `nonce` is the CSP nonce of the loader's own script tag, if the page has one. */
export function installWallets(nonce: string | undefined): WalletsExtension {
  return {
    createExpress(deps, options) {
      const parsed = parseExpressOptions(options ?? {});
      if (parsed === undefined) {
        throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
      }
      return createExpressElement(deps, parsed, nonce);
    },
  };
}

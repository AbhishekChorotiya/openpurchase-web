// The check that keeps a credential from going to an origin outside this build's allowlist.
import { IntegrationError } from "@openpurchase/core/public";

import { isAllowedApiOrigin } from "../../shared/url/api-origin.js";

/** Throws unless `apiBaseUrl` is one of this SDK build's API origins; `caller` names the public API in the message. */
export function assertAllowedApiOrigin(
  apiBaseUrl: string,
  caller: "OpenPurchase" | "retrievePayment",
  isAllowed: (url: string) => boolean = isAllowedApiOrigin,
): void {
  // SECURITY: the credential goes to this origin; never trust the loader's check alone.
  if (!isAllowed(apiBaseUrl)) {
    throw new IntegrationError(
      "invalid_option",
      `${caller}(): \`apiBaseUrl\` must be one of this SDK build's API origins (\`OP_API_ORIGINS\`).`,
    );
  }
}

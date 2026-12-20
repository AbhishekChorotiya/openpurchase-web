// What the controller tells the API about itself.
import type { RetrievePaymentConfig } from "@openpurchase/core/session";

/** `hostOrigin` is the merchant page's origin; the wallet requests send its hostname as `x-merchant-domain`. */
export function createClientInfo(hostOrigin: string): RetrievePaymentConfig["client"] {
  return { version: __OP_VERSION__, source: "hyperswitch-web", platform: "web", hostOrigin };
}

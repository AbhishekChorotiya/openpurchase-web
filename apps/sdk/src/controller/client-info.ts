// What the controller tells the API about itself, and the browser ports every core call uses.
import type { RetrievePaymentConfig } from "@openpurchase/core/session";

import { browserClock, browserDevice } from "./ports/browser-ports.js";
import { createFetchHttp } from "./ports/fetch-http.js";

/** `hostOrigin` is the merchant page's origin; the wallet requests send its hostname as `x-merchant-domain`. */
export function createClientInfo(hostOrigin: string): RetrievePaymentConfig["client"] {
  return { version: __OP_VERSION__, source: "hyperswitch-web", platform: "web", hostOrigin };
}

/** The ports shared by a session engine and a payment retrieval. */
export function createBasePorts(): Pick<
  RetrievePaymentConfig["ports"],
  "http" | "clock" | "device"
> {
  return { http: createFetchHttp(), clock: browserClock, device: browserDevice };
}

// The browser ports every core call uses.
import type { RetrievePaymentConfig } from "@openpurchase/core/session";

import { browserClock, browserDevice } from "./ports/browser-ports.js";
import { createFetchHttp } from "./ports/fetch-http.js";

/** The ports shared by a session engine and a payment retrieval. */
export function createBasePorts(): Pick<
  RetrievePaymentConfig["ports"],
  "http" | "clock" | "device"
> {
  return { http: createFetchHttp(), clock: browserClock, device: browserDevice };
}

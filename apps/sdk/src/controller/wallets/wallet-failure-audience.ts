// Who hears of a wallet page's `wallet.failed` (ADR-050, ADR-052). A failure on the vendor's side that a merchant cannot act on (the
// script did not load: ad-blocker, Brave Shields, no network; the page's CSP blocked its styles or a Trusted Types policy) leaves
// the wallet out of the element's `ready` list and is counted in telemetry; the session's `error` event stays for what a merchant
// can fix or a customer saw fail. The one place to decide it: a new reason does not compile until it is listed here.
import type * as z from "zod/mini";

import type { fromWalletEvents } from "../../shared/protocol/messages/wallet/wallet-common.js";

export type WalletFailureReason = z.output<(typeof fromWalletEvents)["wallet.failed"]>["reason"];

export const WALLET_FAILURE_AUDIENCE = {
  script: "telemetry",
  styles: "telemetry",
  policy: "telemetry",
  // PayPal's own outcomes: the browser cannot open its popup, PayPal says not eligible, its init failed, or it missed the 5 s limit.
  browser: "telemetry",
  not_eligible: "telemetry",
  init: "telemetry",
  timeout: "telemetry",
  // A click found no sheet to open: the customer pressed a button and nothing happened.
  not_ready: "public",
} as const satisfies Record<WalletFailureReason, "public" | "telemetry">;

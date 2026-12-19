// What the controller logs about a wallet page, in one place (ADR-050, ADR-052): a vendor-side failure of a page, an exception of
// its flow. Event names and the enums they carry are the same for every wallet; the sheet's own events (`wallet.availability` for
// a reason the core decided, `wallet.sheet.opened`) are the core's.
import type { WalletType } from "@openpurchase/core/public";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import type { WalletFailureReason } from "./wallet-failure-audience.js";

export function createWalletTelemetry(logger: Pick<Logger, "log">) {
  return {
    /** A page's `wallet.failed`: the enum only, never vendor text. A script that did not load has its own event. */
    failed(wallet: WalletType, reason: WalletFailureReason): void {
      if (reason === "script") {
        logger.log(
          "wallet.script.load_failed",
          { "openpurchase.wallet.type": safe(wallet) },
          "WARN",
        );
      } else {
        logger.log(
          "wallet.availability",
          { "openpurchase.wallet.type": safe(wallet), available: false, reason: safe(reason) },
          "WARN",
        );
      }
    },
    /** SECURITY: only the error class name; the message may contain anything. */
    exception(error: unknown): void {
      logger.log(
        "exception",
        { "exception.type": safe(error instanceof Error ? error.name : typeof error) },
        "ERROR",
      );
    },
  };
}

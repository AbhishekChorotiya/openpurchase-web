// Tests for what the controller logs about a wallet page.
import { describe, expect, it, vi } from "vitest";

import { createWalletTelemetry } from "./wallet-telemetry.js";

describe("createWalletTelemetry", () => {
  it("counts a script that did not load as its own event, and every other failure as an unavailable wallet with the reason", () => {
    const logger = { log: vi.fn() };
    const telemetry = createWalletTelemetry(logger);
    telemetry.failed("google_pay", "script");
    telemetry.failed("paypal", "not_eligible");
    expect(logger.log).toHaveBeenNthCalledWith(
      1,
      "wallet.script.load_failed",
      { "openpurchase.wallet.type": "google_pay" },
      "WARN",
    );
    expect(logger.log).toHaveBeenNthCalledWith(
      2,
      "wallet.availability",
      { "openpurchase.wallet.type": "paypal", available: false, reason: "not_eligible" },
      "WARN",
    );
  });

  it("logs the class name of an exception and never its message", () => {
    const logger = { log: vi.fn() };
    createWalletTelemetry(logger).exception(new TypeError("card 4242 4242 4242 4242"));
    expect(logger.log).toHaveBeenCalledWith(
      "exception",
      { "exception.type": "TypeError" },
      "ERROR",
    );
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain("4242");
  });
});

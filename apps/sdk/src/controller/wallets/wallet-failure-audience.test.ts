import { describe, expect, it } from "vitest";

import { fromWalletEvents } from "../../shared/protocol/messages/wallet/wallet-common.js";
import { WALLET_FAILURE_AUDIENCE } from "./wallet-failure-audience.js";

describe("WALLET_FAILURE_AUDIENCE", () => {
  it("lists exactly the reasons a wallet page can report", () => {
    const reasons = fromWalletEvents["wallet.failed"].shape.reason.options;
    expect(Object.keys(WALLET_FAILURE_AUDIENCE).sort()).toEqual([...reasons].sort());
  });

  it("keeps vendor-side failures out of the merchant's errors and a failed click in", () => {
    expect(WALLET_FAILURE_AUDIENCE).toEqual({
      script: "telemetry",
      styles: "telemetry",
      policy: "telemetry",
      browser: "telemetry",
      not_eligible: "telemetry",
      init: "telemetry",
      timeout: "telemetry",
      not_ready: "public",
    });
  });
});

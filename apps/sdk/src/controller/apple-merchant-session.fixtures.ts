// An Apple merchant session as the core's reader makes it: the only way to get the branded type, as in production.
import type { AppleMerchantSession } from "@openpurchase/core/lib";
import { readSessionTokens } from "@openpurchase/core/api";

export function appleMerchantSession(session: Record<string, unknown>): AppleMerchantSession {
  const tokens = readSessionTokens(
    {
      payment_id: "pay_1",
      session_token: [
        {
          wallet_name: "apple_pay",
          connector: "stripe",
          delayed_session_token: false,
          sdk_next_action: { next_action: "confirm" },
          session_token_data: session,
          payment_request_data: {
            country_code: "US",
            currency_code: "USD",
            total: { label: "Total", type: "final", amount: "1.00" },
            supported_networks: ["visa"],
          },
        },
      ],
    },
    () => undefined,
  );
  const [entry] = tokens?.entries ?? [];
  if (entry?.wallet !== "apple_pay") throw new Error("the merchant session must be readable");
  return entry.merchantSession;
}

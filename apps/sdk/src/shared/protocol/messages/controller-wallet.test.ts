// Tests for the wallet link's schemas: the authorization keeps what the controller reads, and the size cap holds.
import { describe, expect, it } from "vitest";

import { walletToController } from "./controller-wallet.js";

const authorization = {
  paymentMethodData: {
    type: "CARD",
    description: "Visa 1111",
    info: { cardNetwork: "VISA", cardDetails: "1111", billingAddress: { name: "A B" } },
    tokenizationData: { type: "PAYMENT_GATEWAY", token: "tok" },
  },
  email: "a@example.com",
};
const request = walletToController.requests["wallet.authorize"].request;

describe("wallet.authorize", () => {
  it("drops the keys Google adds, so they never reach the form engine", () => {
    const parsed = request.safeParse({
      wallet: "google_pay",
      sheetId: "s",
      authorization: { ...authorization, apiVersion: 2, extra: { x: 1 } },
    });
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).not.toContain("apiVersion");
  });

  it("keeps the funding source and maps a value Google adds to UNKNOWN", () => {
    const withFunding = (cardFundingSource: string) => ({
      wallet: "google_pay",
      sheetId: "s",
      authorization: {
        ...authorization,
        paymentMethodData: {
          ...authorization.paymentMethodData,
          tokenizationData: { type: "PAYMENT_GATEWAY", token: "tok" },
          info: { ...authorization.paymentMethodData.info, cardFundingSource },
        },
      },
    });
    const funded = (source: string) => ({
      authorization: { paymentMethodData: { info: { cardFundingSource: source } } },
    });
    expect(request.safeParse(withFunding("DEBIT")).data).toMatchObject(funded("DEBIT"));
    expect(request.safeParse(withFunding("DEFERRED DEBIT")).data).toMatchObject(funded("UNKNOWN"));
  });

  it("rejects an authorization without a token", () => {
    const { type, description, info } = authorization.paymentMethodData;
    expect(
      request.safeParse({
        wallet: "google_pay",
        sheetId: "s",
        authorization: { ...authorization, paymentMethodData: { type, description, info } },
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown wallet", () => {
    expect(request.safeParse({ wallet: "apple_pay", sheetId: "s", authorization }).success).toBe(
      false,
    );
  });
});

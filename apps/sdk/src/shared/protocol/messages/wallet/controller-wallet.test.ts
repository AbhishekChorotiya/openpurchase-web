// Tests for the wallet link's schemas: the authorization keeps what the controller reads, and the size cap holds.
import { describe, expect, it } from "vitest";

import { controllerToWallet, walletToController } from "./controller-wallet.js";

const googleAuthorization = {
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
      authorization: { ...googleAuthorization, apiVersion: 2, extra: { x: 1 } },
    });
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).not.toContain("apiVersion");
  });

  it("keeps the funding source and maps a value Google adds to UNKNOWN", () => {
    const withFunding = (cardFundingSource: string) => ({
      wallet: "google_pay",
      sheetId: "s",
      authorization: {
        ...googleAuthorization,
        paymentMethodData: {
          ...googleAuthorization.paymentMethodData,
          tokenizationData: { type: "PAYMENT_GATEWAY", token: "tok" },
          info: { ...googleAuthorization.paymentMethodData.info, cardFundingSource },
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
    const { type, description, info } = googleAuthorization.paymentMethodData;
    expect(
      request.safeParse({
        wallet: "google_pay",
        sheetId: "s",
        authorization: { ...googleAuthorization, paymentMethodData: { type, description, info } },
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown wallet, and a wallet's tag with the other wallet's authorization", () => {
    expect(
      request.safeParse({ wallet: "paypal", sheetId: "s", authorization: googleAuthorization })
        .success,
    ).toBe(false);
    expect(
      request.safeParse({ wallet: "apple_pay", sheetId: "s", authorization: googleAuthorization })
        .success,
    ).toBe(false);
  });

  describe("for Apple Pay", () => {
    const apple = {
      paymentData: '{"data":"x"}',
      paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit" },
      transactionIdentifier: "tx_1",
    };
    const message = (authorization: unknown) => ({
      wallet: "apple_pay",
      sheetId: "s",
      authorization,
    });

    it("keeps the fields the controller reads and drops the keys Apple adds", () => {
      const parsed = request.safeParse(
        message({
          ...apple,
          paymentMethod: { ...apple.paymentMethod, paymentPass: { x: 1 } },
          billingContact: { givenName: "Ada", extra: 1 },
          shippingContact: { emailAddress: "a@example.com", addressLines: ["1 Road"] },
          other: 1,
        }),
      );
      expect(parsed.success).toBe(true);
      expect(parsed.data).toEqual(
        message({
          ...apple,
          billingContact: { givenName: "Ada" },
          shippingContact: { emailAddress: "a@example.com", addressLines: ["1 Road"] },
        }),
      );
    });

    it("rejects a token without its data, and a payment_data over the cap", () => {
      const { paymentData, ...without } = apple;
      expect(paymentData).toBeTruthy();
      expect(request.safeParse(message(without)).success).toBe(false);
      expect(
        request.safeParse(message({ ...apple, paymentData: "x".repeat(20_001) })).success,
      ).toBe(false);
    });

    it("answers with a status, and a failure carries exactly one catalog text", () => {
      const { response } = walletToController.requests["wallet.authorize"];
      expect(response.safeParse({ status: "success" }).success).toBe(true);
      expect(
        response.safeParse({ status: "failure", errors: [{ code: "unknown", message: "No" }] })
          .success,
      ).toBe(true);
      expect(response.safeParse({ status: "failure", errors: [] }).success).toBe(false);
    });
  });
});

describe("wallet.validate", () => {
  const { request: validate, response } = walletToController.requests["wallet.validate"];

  it("takes a sheet id and answers with Apple's merchant session or with none", () => {
    expect(validate.safeParse({ sheetId: "s" }).success).toBe(true);
    expect(validate.safeParse({ sheetId: "s", wallet: "apple_pay" }).success).toBe(false);
    expect(
      response.safeParse({ merchantSession: { merchantSessionIdentifier: "m" } }).success,
    ).toBe(true);
    expect(response.safeParse({}).success).toBe(true);
    expect(response.safeParse({ merchantSession: "text" }).success).toBe(false);
  });
});

describe("the sheet's life events", () => {
  const { events } = walletToController;
  it("names the sheet in a click and a cancel, and refuses one without it", () => {
    expect(events["wallet.click"].safeParse({ wallet: "google_pay", sheetId: "s" }).success).toBe(
      true,
    );
    expect(events["wallet.click"].safeParse({ wallet: "google_pay" }).success).toBe(false);
    const cancel = { wallet: "paypal", sheetId: "s", reason: "user" };
    expect(events["wallet.cancel"].safeParse(cancel).success).toBe(true);
    expect(events["wallet.cancel"].safeParse({ wallet: "paypal", reason: "user" }).success).toBe(
      false,
    );
    expect(
      events["wallet.click"].safeParse({ wallet: "paypal", sheetId: "s".repeat(65) }).success,
    ).toBe(false);
  });

  it("takes the busy push as one boolean and nothing else", () => {
    const busy = controllerToWallet.events["wallet.busy"];
    expect(busy.safeParse({ isBusy: true }).success).toBe(true);
    expect(busy.safeParse({ isBusy: "yes" }).success).toBe(false);
    expect(busy.safeParse({ isBusy: true, extra: 1 }).success).toBe(false);
  });
});

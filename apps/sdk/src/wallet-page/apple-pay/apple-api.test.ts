// Tests for what the page reads from Safari's `ApplePaySession`.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canMakePayments,
  pickVersion,
  readApplePay,
  readAuthorization,
  toApplePayError,
} from "./apple-api.js";

afterEach(() => {
  Reflect.deleteProperty(window, "ApplePaySession");
  Reflect.deleteProperty(window, "ApplePayError");
});

const session = (over: object = {}) =>
  Object.assign(vi.fn(), { canMakePayments: () => true, supportsVersion: () => true, ...over });

describe("readApplePay", () => {
  it("is undefined where Safari has no session, or one that lacks the calls the page needs", () => {
    expect(readApplePay(window)).toBeUndefined();
    Reflect.set(window, "ApplePaySession", vi.fn());
    expect(readApplePay(window)).toBeUndefined();
  });

  it("is the session class once it has both calls", () => {
    const api = session();
    Reflect.set(window, "ApplePaySession", api);
    expect(readApplePay(window)).toBe(api);
  });
});

describe("canMakePayments and pickVersion", () => {
  it("say no when Safari throws", () => {
    const api = session({
      canMakePayments: () => {
        throw new Error("not allowed in this frame");
      },
      supportsVersion: () => {
        throw new Error("not allowed in this frame");
      },
    });
    Reflect.set(window, "ApplePaySession", api);
    const read = readApplePay(window);
    expect(read && canMakePayments(read)).toBe(false);
    expect(read && pickVersion(read)).toBeUndefined();
  });

  it("pick the newest version Safari supports", () => {
    Reflect.set(window, "ApplePaySession", session({ supportsVersion: (v: number) => v <= 10 }));
    const read = readApplePay(window);
    expect(read && pickVersion(read)).toBe(10);
  });
});

describe("toApplePayError", () => {
  it("is undefined without Safari's class, and an unknown-code error with it", () => {
    expect(toApplePayError(window, "Failed")).toBeUndefined();
    Reflect.set(
      window,
      "ApplePayError",
      class {
        readonly code: string;
        readonly field: undefined;
        readonly message: string;
        constructor(code: string, field: undefined, message: string) {
          this.code = code;
          this.field = field;
          this.message = message;
        }
      },
    );
    expect(toApplePayError(window, "Failed")).toMatchObject({ code: "unknown", message: "Failed" });
  });
});

describe("readAuthorization", () => {
  it("keeps the token as the JSON text Safari gave and the contacts, and nothing else", () => {
    const result = readAuthorization({
      token: {
        paymentData: { data: "x", version: "EC_v1" },
        paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit" },
        transactionIdentifier: "tx_1",
        extra: 1,
      },
      billingContact: { givenName: "Ada" },
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      paymentData: '{"data":"x","version":"EC_v1"}',
      billingContact: { givenName: "Ada" },
    });
  });

  it("fails for a payment with no token", () => {
    expect(readAuthorization({}).success).toBe(false);
    expect(readAuthorization(undefined).success).toBe(false);
  });
});

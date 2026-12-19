// Tests for the express checkout options schema: the merchant's keys and values are checked, nothing else gets through.
import { describe, expect, it } from "vitest";

import { expressOptionsSchema } from "./express-intent.js";
import { walletPageOptionsSchema } from "./express-options.js";

const accepts = (options: unknown): boolean => expressOptionsSchema.safeParse(options).success;

describe("expressOptionsSchema", () => {
  it("accepts no options and every documented key", () => {
    expect(accepts({})).toBe(true);
    expect(
      accepts({
        wallets: { google_pay: "show", paypal: "hide" },
        order: ["paypal", "google_pay"],
        buttons: { height: 48, type: "buy", theme: "dark" },
        collect: { email: true, billingAddress: false, shippingAddress: true },
        confirmation: "manual",
      }),
    ).toBe(true);
  });

  it.each([
    ["an unknown key", { shippingOptions: [] }],
    ["a phone to collect", { collect: { phone: true } }],
    ["an unknown confirmation", { confirmation: "later" }],
    ["a collect value that is not a boolean", { collect: { email: "yes" } }],
    ["an unknown wallet", { wallets: { samsung_pay: "show" } }],
    ["a visibility that is not show or hide", { wallets: { google_pay: "on" } }],
    [
      "more than three wallets in the order",
      { order: ["paypal", "paypal", "google_pay", "apple_pay"] },
    ],
    ["a height below 40", { buttons: { height: 39 } }],
    ["a height above 55", { buttons: { height: 56 } }],
    ["a fractional height", { buttons: { height: 44.5 } }],
    ["an unknown button type", { buttons: { type: "donate" } }],
    ["an unknown button key", { buttons: { radius: 4 } }],
  ])("refuses %s", (name, options) => {
    expect(accepts(options)).toBe(false);
  });
});

describe("walletPageOptionsSchema", () => {
  it("takes the look of the buttons and nothing the sheet collects or how it pays", () => {
    expect(walletPageOptionsSchema.safeParse({ buttons: { height: 44 } }).success).toBe(true);
    expect(walletPageOptionsSchema.safeParse({ collect: { email: true } }).success).toBe(false);
    expect(walletPageOptionsSchema.safeParse({ confirmation: "manual" }).success).toBe(false);
  });
});

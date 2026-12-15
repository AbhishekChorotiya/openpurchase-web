// Tests for the express checkout options schema: the merchant's keys and values are checked, nothing else gets through.
import { describe, expect, it } from "vitest";

import { expressOptionsSchema } from "./express-options.js";

const accepts = (options: unknown): boolean => expressOptionsSchema.safeParse(options).success;

describe("expressOptionsSchema", () => {
  it("accepts no options and every documented key", () => {
    expect(accepts({})).toBe(true);
    expect(
      accepts({
        wallets: { google_pay: "show", paypal: "hide" },
        order: ["paypal", "google_pay"],
        buttons: { height: 48, type: "buy", theme: "dark" },
      }),
    ).toBe(true);
  });

  it.each([
    ["an unknown key", { collect: {} }],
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

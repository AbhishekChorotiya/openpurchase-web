// Tests for encoding and decoding frame boot params.
import { describe, expect, it } from "vitest";

import { type FrameBootParams, parseBootParams, toFrameUrl } from "./boot-params.js";
import { PROTOCOL_VERSION } from "./envelope.js";
import { WALLET_PAGES } from "../wallets/wallet-pages.js";

const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "element",
  frameId: `el_${"a".repeat(16)}`,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
};

function fragmentOf(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const base64 = btoa(String.fromCharCode(...bytes));
  return `#${base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

describe("toFrameUrl / parseBootParams", () => {
  it("round-trips through the frame URL fragment", () => {
    const url = toFrameUrl("https://sdk.example", "1.2.3", boot);
    expect(url.startsWith("https://sdk.example/v1.2.3/element.html#")).toBe(true);
    expect(parseBootParams(new URL(url).hash)).toEqual(boot);
  });

  it("round-trips a short locale and rejects a malformed one", () => {
    const url = toFrameUrl("https://sdk.example", "1.2.3", { ...boot, locale: "ar" });
    expect(parseBootParams(new URL(url).hash)?.locale).toBe("ar");
    for (const locale of ["", "AR", "ar_EG", "a", "ar-EG-x-extra-long-tag-aaaaaaaaaaaaaaaa", 5]) {
      expect(parseBootParams(fragmentOf({ ...boot, locale }))).toBeUndefined();
    }
  });

  it("round-trips the express and wallet page runtimes with an accessible name, and bounds the name", () => {
    for (const runtime of ["express", "google-pay"] as const) {
      const url = toFrameUrl("https://wallet.example", "1.2.3", { ...boot, runtime, title: "Pay" });
      expect(url.startsWith(`https://wallet.example/v1.2.3/${runtime}.html#`)).toBe(true);
      expect(parseBootParams(new URL(url).hash)).toMatchObject({ runtime, title: "Pay" });
    }
    expect(parseBootParams(fragmentOf({ ...boot, title: "x".repeat(65) }))).toBeUndefined();
  });

  it.each(WALLET_PAGES)("boots the $wallet page from its runtime", ({ runtime }) => {
    const url = toFrameUrl("https://wallet.example", "1.0.0", {
      protocol: PROTOCOL_VERSION,
      runtime,
      frameId: `el_${"a".repeat(16)}`,
      controllerId: `ctl_${"b".repeat(16)}`,
      hostOrigin: "https://sdk.example",
      bootNonce: "c".repeat(32),
    });
    expect(url).toContain(`/v1.0.0/${runtime}.html#`);
    expect(parseBootParams(new URL(url).hash)?.runtime).toBe(runtime);
  });

  it("accepts an http host origin (localhost development)", () => {
    const hash = fragmentOf({ ...boot, hostOrigin: "http://localhost:5252" });
    expect(parseBootParams(hash)?.hostOrigin).toBe("http://localhost:5252");
  });

  it.each([
    ["not base64", "#!!!"],
    ["base64 of non-JSON", `#${btoa("hello")}`],
    ["an empty hash", ""],
  ])("returns undefined for %s", (name, hash) => {
    expect(parseBootParams(hash)).toBeUndefined();
  });

  it.each([
    ["a different protocol major", { ...boot, protocol: 2 }],
    ["an unknown runtime", { ...boot, runtime: "popup" }],
    ["a malformed frame id", { ...boot, frameId: "el_XYZ" }],
    ["a malformed controller id", { ...boot, controllerId: "el_" + "a".repeat(16) }],
    ["a non-URL host origin", { ...boot, hostOrigin: "javascript:alert(1)" }],
    ["a short boot nonce", { ...boot, bootNonce: "abc" }],
    ["an extra key", { ...boot, extra: true }],
    ["a non-object", "element"],
  ])("rejects %s", (name, params) => {
    expect(parseBootParams(fragmentOf(params))).toBeUndefined();
  });

  it("round-trips an element type and rejects an unknown one", () => {
    const withType = { ...boot, elementType: "card" as const };
    expect(
      parseBootParams(new URL(toFrameUrl("https://sdk.example", "1.0.0", withType)).hash),
    ).toEqual(withType);
    expect(parseBootParams(fragmentOf({ ...boot, elementType: "iban" }))).toBeUndefined();
  });

  it.each(["card", "cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const)(
    "accepts the %s element type",
    (elementType) => {
      expect(parseBootParams(fragmentOf({ ...boot, elementType }))?.elementType).toBe(elementType);
    },
  );

  it("accepts the form runtime for the address element", () => {
    const url = toFrameUrl("https://sdk.example", "1.2.3", { ...boot, runtime: "form" });
    expect(url.startsWith("https://sdk.example/v1.2.3/form.html#")).toBe(true);
    expect(parseBootParams(new URL(url).hash)?.runtime).toBe("form");
  });

  it("accepts the payment runtime for the payment element, and refuses its options in the fragment", () => {
    const url = toFrameUrl("https://sdk.example", "1.2.3", { ...boot, runtime: "payment" });
    expect(url.startsWith("https://sdk.example/v1.2.3/payment.html#")).toBe(true);
    expect(parseBootParams(new URL(url).hash)?.runtime).toBe("payment");
    expect(
      parseBootParams(fragmentOf({ ...boot, runtime: "payment", options: { layout: "tabs" } })),
    ).toBeUndefined();
  });

  // SECURITY: the fragment is page-readable; address options travel on element.options only.
  it("rejects address options in the fragment", () => {
    for (const options of [
      { mode: "billing" },
      { defaultValues: { "billing.address.line1": "x" } },
    ]) {
      expect(parseBootParams(fragmentOf({ ...boot, runtime: "form", options }))).toBeUndefined();
    }
  });

  it("round-trips validated element options and rejects bad ones", () => {
    const options = {
      placeholder: "Card",
      disabled: true,
      autoAdvance: false,
      showBrandIcon: false,
      brand: "amex",
    };
    const withOptions = { ...boot, elementType: "cardCvc" as const, options };
    expect(parseBootParams(fragmentOf(withOptions))).toEqual(withOptions);
    for (const bad of [
      { brand: "bitcoin" },
      { placeholder: "x".repeat(65) },
      { disabled: "yes" },
      { showBrandIcon: "yes" },
    ]) {
      expect(parseBootParams(fragmentOf({ ...boot, options: bad }))).toBeUndefined();
    }
  });
});

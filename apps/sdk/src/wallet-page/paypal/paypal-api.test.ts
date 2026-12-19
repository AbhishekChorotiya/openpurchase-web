// Tests for what the page reads from PayPal's SDK and its pinned URL.
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  isPolicyViolation,
  isWindowClosed,
  PAYPAL_ENVIRONMENT,
  PAYPAL_SDK_URL,
  paypalSdkUrl,
  readPaypalApi,
} from "./paypal-api.js";

afterEach(() => {
  Reflect.deleteProperty(window, "paypal");
});

describe("paypalSdkUrl", () => {
  it("pins one exact version on the host of the build's environment", () => {
    expect(paypalSdkUrl("test")).toBe("https://www.sandbox.paypal.com/web-sdk/v6.74.0/core");
    expect(paypalSdkUrl("production")).toBe("https://www.paypal.com/web-sdk/v6.74.0/core");
  });

  it("is the test build's URL here, and the environment the controller must agree with", () => {
    expect(PAYPAL_SDK_URL).toBe(paypalSdkUrl("test"));
    expect(PAYPAL_ENVIRONMENT).toBe("TEST");
  });
});

describe("readPaypalApi", () => {
  it("finds the API once the script defined it, and nothing before or for anything else", () => {
    expect(readPaypalApi(window)).toBeUndefined();
    Reflect.set(window, "paypal", { createInstance: () => undefined });
    expect(readPaypalApi(window)).toBeUndefined();
    Reflect.set(window, "paypal", {
      createInstance: () => undefined,
      isBrowserSupportedByPayPal: () => true,
    });
    expect(readPaypalApi(window)).toBeDefined();
  });
});

describe("isPolicyViolation", () => {
  const violation = (effectiveDirective: string) =>
    Object.assign(new Event("securitypolicyviolation"), { effectiveDirective });

  it("is true for Trusted Types directives only", () => {
    expect(isPolicyViolation(violation("trusted-types"))).toBe(true);
    expect(isPolicyViolation(violation("require-trusted-types-for"))).toBe(true);
    expect(isPolicyViolation(violation("script-src-elem"))).toBe(false);
    expect(isPolicyViolation(violation("img-src"))).toBe(false);
    expect(isPolicyViolation(new Event("securitypolicyviolation"))).toBe(false);
  });
});

describe("isWindowClosed", () => {
  it("is true for PayPal's closed-window error and for nothing else", () => {
    expect(isWindowClosed(new Error("Window is closed, can not determine type"))).toBe(true);
    expect(isWindowClosed(new Error("popup blocked"))).toBe(false);
    expect(isWindowClosed("Window is closed")).toBe(false);
    expect(isWindowClosed(undefined)).toBe(false);
  });
});

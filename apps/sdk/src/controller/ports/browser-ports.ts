// Core's Clock/Random/Device ports implemented over real browser APIs.
import type { ClockPort, DevicePort, RandomPort } from "@openpurchase/core/ports";

export const browserClock: ClockPort = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => {
    if (typeof handle === "number") clearTimeout(handle);
  },
};

export const browserRandom: RandomPort = {
  getRandomValues: (array) => {
    // Core's port type is buffer-agnostic; Web Crypto fills the same array in place.
    crypto.getRandomValues(array as Uint8Array<ArrayBuffer>);
    return array;
  },
};

export const browserDevice: DevicePort = {
  // Coarse name for `x-browser-name`; the backend uses it to pick the Apple Pay flow.
  browserName: () => {
    const { userAgent } = navigator;
    if (userAgent.includes("Edg/")) return "Edge";
    if (userAgent.includes("Firefox/")) return "Firefox";
    if (userAgent.includes("Chrome/")) return "Chrome";
    if (userAgent.includes("Safari/")) return "Safari";
    return undefined;
  },
  browserInfo: () => ({
    userAgent: navigator.userAgent,
    language: navigator.language,
    colorDepth: screen.colorDepth,
    screenHeight: screen.height,
    screenWidth: screen.width,
    timeZone: new Date().getTimezoneOffset(),
  }),
};

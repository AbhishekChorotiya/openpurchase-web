// Tests for the allowed-API-origin check.
import { describe, expect, it } from "vitest";

import { isAllowedApiOrigin } from "./api-origin.js";

describe("isAllowedApiOrigin", () => {
  it.each([
    "https://sandbox.hyperswitch.io",
    "https://sandbox.hyperswitch.io/",
    "http://localhost:9000",
    "http://127.0.0.1:1234",
    "https://localhost:5252",
  ])("allows %s", (value) => {
    expect(isAllowedApiOrigin(value)).toBe(true);
  });

  it.each([
    "https://api.example.com",
    "https://api.example.com/v1",
    "https://api.example.com?x=1",
    "https://user:pass@api.example.com",
    "http://api.example.com",
    "ws://api.example.com",
    "not a url",
    "",
  ])("rejects %s", (value) => {
    expect(isAllowedApiOrigin(value)).toBe(false);
  });
});

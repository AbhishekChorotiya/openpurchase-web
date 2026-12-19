// Tests for parsePublishableKey: parses the environment out of a publishable key.
import { IntegrationError } from "@openpurchase/core/public";
import { describe, expect, it } from "vitest";

import { parsePublishableKey } from "./publishable-key.js";
import { errorMessage } from "../../shared/matchers.fixtures.js";

const hex32 = "0123456789abcdef0123456789abcdef";

describe("parsePublishableKey", () => {
  it.each(["dev", "integ", "snd", "prd"] as const)("returns the environment of pk_%s_…", (env) => {
    expect(parsePublishableKey(`pk_${env}_${hex32}`)).toBe(env);
  });

  it.each([
    ["a secret key", `sk_snd_${hex32}`],
    ["an unknown environment", `pk_test_${hex32}`],
    ["a short id", "pk_snd_0123abcd"],
    ["uppercase hex", `pk_snd_${hex32.toUpperCase()}`],
    ["trailing content", `pk_snd_${hex32} `],
    ["a non-string", 42],
    ["undefined", undefined],
  ])("throws IntegrationError for %s", (name, key) => {
    let thrown: unknown;
    try {
      parsePublishableKey(key);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IntegrationError);
    expect(thrown).toMatchObject({ code: "invalid_publishable_key" });
    // SECURITY: the message must not echo the value (it may be a secret key).
    expect(errorMessage(thrown)).not.toContain(hex32);
  });
});

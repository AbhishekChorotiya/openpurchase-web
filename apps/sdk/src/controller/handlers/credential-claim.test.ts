// Tests for the one-credential-per-frame guard shared by session.init and payment.retrieve.
import { describe, expect, it } from "vitest";

import { thrownBy } from "../../shared/matchers.fixtures.js";
import { createCredentialClaim } from "./credential-claim.js";

describe("createCredentialClaim", () => {
  it("allows the first claim and throws invalid_option with the message on every later one", () => {
    const claim = createCredentialClaim();
    expect(() => {
      claim("first");
    }).not.toThrow();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(
        thrownBy(() => {
          claim("taken");
        }),
      ).toMatchObject({ code: "invalid_option", message: "taken" });
    }
  });
});

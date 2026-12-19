// Tests for the payment.retrieve host-link handler: one credential per frame, allowlisted origin, no leaks.
import { IntegrationError } from "@openpurchase/core/public";
import { describe, expect, it, vi } from "vitest";

import { thrownBy } from "../../shared/matchers.fixtures.js";
import { fakeLogger, fakePorts } from "../fakes.fixtures.js";
import { createCredentialClaim } from "./credential-claim.js";
import { createPaymentRetrieveHandler } from "./payment-retrieve.js";

const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;
const request = {
  publishableKey: "pk_snd_x",
  clientSecret: "pay_1_secret_x", // gitleaks:allow
  apiBaseUrl: "https://api.example",
  locale: "en",
};

function setup(options: { isAllowed?: boolean; claim?: () => void } = {}) {
  const retrieve = vi.fn().mockResolvedValue({ status: "succeeded", payment });
  const claim = createCredentialClaim();
  const handler = createPaymentRetrieveHandler({
    claimCredential:
      options.claim ??
      (() => {
        claim("taken");
      }),
    isAllowedApiOrigin: () => options.isAllowed ?? true,
    base: {
      client: { version: "1", source: "hyperswitch-web", platform: "web" },
      ports: fakePorts(),
      nextId: () => "id",
      logger: fakeLogger(),
    },
    retrieve,
  });
  return { handler, retrieve };
}

describe("createPaymentRetrieveHandler", () => {
  it("retrieves with the credential and returns the result", async () => {
    const { handler, retrieve } = setup();
    await expect(handler(request)).resolves.toEqual({ status: "succeeded", payment });
    expect(retrieve).toHaveBeenCalledWith(
      expect.objectContaining({
        publishableKey: "pk_snd_x",
        credential: { clientSecret: "pay_1_secret_x", sdkAuthorization: undefined },
        apiBaseUrl: "https://api.example",
        locale: "en",
      }),
    );
  });

  it("is one-shot: a second retrieve on the frame throws before any request", async () => {
    const { handler, retrieve } = setup();
    await handler(request);
    expect(thrownBy(() => handler(request))).toMatchObject({ code: "invalid_option" });
    expect(retrieve).toHaveBeenCalledOnce();
  });

  it("is refused on a frame that already took a credential, such as one that did session.init", () => {
    const { handler, retrieve } = setup({
      claim: () => {
        throw new IntegrationError("invalid_option", "taken");
      },
    });
    expect(() => handler(request)).toThrow(IntegrationError);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("refuses an api origin outside the build's allowlist without sending the credential", () => {
    const { handler, retrieve } = setup({ isAllowed: false });
    expect(
      thrownBy(() => handler({ ...request, apiBaseUrl: "https://evil.example" })),
    ).toMatchObject({
      code: "invalid_option",
    });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("keeps the credential out of the error it throws", () => {
    const { handler } = setup({ isAllowed: false });
    let message = "";
    try {
      void handler(request);
    } catch (error) {
      message = String(error);
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("pay_1_secret_x");
  });
});

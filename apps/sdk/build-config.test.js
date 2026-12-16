// The wallet origin setting: validated like the SDK origin and never the same origin.
import { afterEach, describe, expect, it } from "vitest";

import { sdkDefines } from "./build-config.js";

const RELEASE = {
  OP_SDK_ORIGIN: "https://sdk.example",
  OP_WALLET_ORIGIN: "https://wallet.example",
  OP_API_ORIGINS: JSON.stringify({
    dev: "https://dev.example",
    integ: "https://integ.example",
    snd: "https://snd.example",
    prd: "https://prd.example",
  }),
};
const saved = { ...process.env };

function release(overrides) {
  process.env = { ...saved, ...RELEASE, ...overrides };
  return () => sdkDefines("production");
}

afterEach(() => {
  process.env = { ...saved };
});

describe("OP_WALLET_ORIGIN", () => {
  it("defaults in development to a different site from the SDK origin", () => {
    const defines = sdkDefines("development");
    expect(new URL(JSON.parse(defines.__OP_SDK_ORIGIN__)).hostname).toBe("localhost");
    expect(JSON.parse(defines.__OP_WALLET_ORIGIN__)).toBe("http://127.0.0.1:9051");
  });

  it("is injected as an origin in a release build", () => {
    expect(
      release({ OP_WALLET_ORIGIN: "https://wallet.example/path" })().__OP_WALLET_ORIGIN__,
    ).toBe('"https://wallet.example"');
  });

  it("is required in a release build", () => {
    expect(release({ OP_WALLET_ORIGIN: undefined })).toThrow(/OP_WALLET_ORIGIN/);
  });

  it("must be https in a release build", () => {
    expect(release({ OP_WALLET_ORIGIN: "http://wallet.example" })).toThrow(/https/);
  });

  it("accepts the HTTPS dev pair on localhost, still as two origins", () => {
    const local = {
      OP_SDK_ORIGIN: "https://localhost:9050",
      OP_WALLET_ORIGIN: "https://localhost:9051",
    };
    expect(JSON.parse(release(local)().__OP_WALLET_ORIGIN__)).toBe("https://localhost:9051");
    expect(release({ ...local, OP_WALLET_ORIGIN: "https://localhost:9050" })).toThrow(
      /different origin/,
    );
  });

  it("must differ from the SDK origin", () => {
    expect(release({ OP_WALLET_ORIGIN: "https://sdk.example" })).toThrow(/different origin/);
  });
});

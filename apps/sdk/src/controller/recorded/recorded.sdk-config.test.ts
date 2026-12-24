// Tests the recorded E2 responses (@repo/recorded-responses) through the reader and the session engine.
// Re-recording with `capture.ts` re-runs this, so a change in the backend's answer shows up here.
import { readSdkConfig } from "@openpurchase/core/api";
import type { ContractIssue } from "@openpurchase/core/api";
import type { HttpRequest, HttpResponse } from "@openpurchase/core/ports";
import { createSessionEngine, type SessionEngineConfig } from "@openpurchase/core/session";
import cardsMethods from "@repo/recorded-responses/cards/payment-methods.json" with { type: "json" };
import sdkConfig1 from "@repo/recorded-responses/sdk-config-1.json" with { type: "json" };
import sdkConfig2 from "@repo/recorded-responses/sdk-config-2.json" with { type: "json" };
import { describe, expect, it, vi } from "vitest";

const recordedConfigs = [
  { file: "sdk-config-1.json", recorded: sdkConfig1, contexts: 805 },
  { file: "sdk-config-2.json", recorded: sdkConfig2, contexts: 798 },
] as const;

describe("recorded E2 responses through readSdkConfig", () => {
  for (const { file, recorded, contexts } of recordedConfigs) {
    it(`${file} reads without issues`, () => {
      const issues: ContractIssue[] = [];
      const config = readSdkConfig(recorded.body, (issue) => issues.push(issue));
      expect(issues).toEqual([]);
      expect(config).toBeDefined();
      expect(config?.counts).toEqual({ contexts, overrides: 88, defaultConfigs: 1759 });
      expect(config?.vaultingAction).toBe("skip");
      expect(config?.profile).toEqual({
        collectShippingFromWallet: false,
        collectBillingFromWallet: false,
        shouldAlwaysCollectBillingFromWallet: false,
        shouldAlwaysCollectShippingFromWallet: false,
      });
      expect(config?.connectors.length).toBeGreaterThan(0);
      expect(config?.paymentMethods.length).toBeGreaterThan(0);
      expect(Object.keys(config?.raw.reveal().dimensions ?? {}).length).toBeGreaterThan(0);
    });
  }

  it("keeps the raw config out of JSON", () => {
    const config = readSdkConfig(sdkConfig1.body, () => undefined);
    expect(JSON.stringify(config?.raw)).toBe('"[redacted]"');
  });
});

const json = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: {},
  body: JSON.stringify(body),
});

describe("the session engine with the recorded E1 and E2", () => {
  it("loads, and keeps the recorded config", async () => {
    const requests: HttpRequest[] = [];
    const logged: { name: string; attributes: unknown }[] = [];
    const config: SessionEngineConfig = {
      publishableKey: "pk_snd_mock",
      credential: { clientSecret: "pay_mock_cards_secret_MockSecret" },
      apiBaseUrl: "https://api.example.test",
      locale: "en",
      client: { version: "0.0.0", source: "hyperswitch-web", platform: "web" },
      ports: {
        http: {
          send: (request) => {
            requests.push(request);
            const isE2 = request.url.includes("/v1/sdk/configs/");
            const recorded = isE2 ? sdkConfig1 : cardsMethods;
            return Promise.resolve(json(recorded.status, recorded.body));
          },
        },
        clock: {
          now: () => Date.now(),
          setTimeout: () => 0,
          clearTimeout: () => undefined,
        },
        device: {
          browserName: () => "Chrome",
          browserInfo: () => ({
            userAgent: "Chrome",
            language: "en",
            colorDepth: 24,
            screenHeight: 900,
            screenWidth: 1440,
            timeZone: 0,
          }),
        },
        host: {
          navigate: () => Promise.resolve({ accepted: false }),
          runDdc: () => Promise.resolve({ kind: "timeout" }),
          runThreeDsMethod: () => Promise.resolve({ kind: "timeout" }),
          runAuthorize: () => Promise.resolve({ kind: "timeout" }),
        },
      },
      nextId: () => "req-1",
      logger: {
        log: (name, attributes) => {
          logged.push({ name, attributes });
        },
        flush: () => undefined,
        destroy: () => undefined,
      },
    };
    const result = await createSessionEngine(config);
    if (!result.ok) throw new Error("expected the engine to load");
    const engine = result.value;
    await vi.waitFor(() => {
      expect(logged.map(({ name }) => name)).toContain("forms.config_loaded");
    });
    expect(engine.snapshot.getState().state).toBe("ready");
    expect(requests.filter((request) => request.url.includes("/v1/sdk/configs/"))).toHaveLength(1);
    expect(logged.find(({ name }) => name === "forms.config_loaded")?.attributes).toMatchObject({
      "openpurchase.sdk_config.context_count": 805,
    });
    engine.destroy();
  });
});

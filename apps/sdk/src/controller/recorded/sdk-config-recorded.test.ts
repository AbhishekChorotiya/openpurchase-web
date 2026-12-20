// Tests the recorded E2 responses (apps/playground/server/fixtures) through the reader and the session engine.
// Re-recording with `capture.ts` re-runs this, so a change in the backend's answer shows up here.
import { readFileSync } from "node:fs";

import { readSdkConfig } from "@openpurchase/core/api";
import type { ContractIssue } from "@openpurchase/core/api";
import type { HttpRequest, HttpResponse } from "@openpurchase/core/ports";
import { createSessionEngine, type SessionEngineConfig } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

const fixtures = new URL("../../../../playground/server/fixtures/", import.meta.url);

const recordedSchema = z.object({ status: z.number(), body: z.unknown() });

const readRecorded = (path: string) =>
  z.parse(recordedSchema, JSON.parse(readFileSync(new URL(path, fixtures), "utf8")));

const recordedConfigs = [
  { file: "sdk-config-1.json", contexts: 805 },
  { file: "sdk-config-2.json", contexts: 798 },
] as const;

describe("recorded E2 responses through readSdkConfig", () => {
  for (const { file, contexts } of recordedConfigs) {
    it(`${file} reads without issues`, () => {
      const issues: ContractIssue[] = [];
      const config = readSdkConfig(readRecorded(file).body, (issue) => issues.push(issue));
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
    const config = readSdkConfig(readRecorded("sdk-config-1.json").body, () => undefined);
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
    const e1 = readRecorded("cards/payment-methods.json");
    const e2 = readRecorded("sdk-config-1.json");
    const requests: HttpRequest[] = [];
    const config: SessionEngineConfig = {
      publishableKey: "pk_snd_mock",
      credential: { clientSecret: "pay_mock_cards_secret_MockSecret" }, // gitleaks:allow
      apiBaseUrl: "https://api.example.test",
      locale: "en",
      client: { version: "0.0.0", source: "hyperswitch-web", platform: "web" },
      ports: {
        http: {
          send: (request) => {
            requests.push(request);
            const isE2 = request.url.includes("/v1/sdk/configs/");
            return Promise.resolve(isE2 ? json(e2.status, e2.body) : json(e1.status, e1.body));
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
      logger: { log: () => undefined, flush: () => undefined, destroy: () => undefined },
    };
    const result = await createSessionEngine(config);
    if (!result.ok) throw new Error("expected the engine to load");
    const engine = result.value;
    await vi.waitFor(() => {
      expect(engine.sdkConfig().status).toBe("ready");
    });
    expect(engine.snapshot.getState().state).toBe("ready");
    expect(requests.filter((request) => request.url.includes("/v1/sdk/configs/"))).toHaveLength(1);
    const state = engine.sdkConfig();
    if (state.status === "ready") expect(state.config.counts.contexts).toBe(805);
    engine.destroy();
  });
});

// Conformance of the form engine against the full recorded E2 config (doc 24 §10): for every connector the recorded
// profile offers for cards and a sample of countries, the fields a confirm collects (seen from the E4 body a real session
// engine sends) equal what a second, independent evaluation of the recorded config says is required.
// The reference below is deliberately not the engine's code: strict condition match, ascending priority, last wins.
import { readFileSync } from "node:fs";

import { markSensitive, ok } from "@openpurchase/core/lib";
import type { HttpRequest, HttpResponse } from "@openpurchase/core/ports";
import { createSessionEngine, type SessionEngine } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

const fixtures = new URL("../../../../playground/server/fixtures/", import.meta.url);

interface Context {
  readonly condition: Readonly<Record<string, unknown>>;
  readonly priority: number;
  readonly override_with_keys: readonly string[];
}
interface Rule {
  readonly criteria_value: string;
  readonly eligible_connectors: readonly string[];
}
interface MethodType {
  readonly payment_method_type: string;
  readonly criteria_rules: readonly Rule[];
}
interface Method {
  readonly payment_method: string;
  readonly payment_method_types: readonly MethodType[];
}
interface SdkConfigBody {
  readonly raw_configs: {
    readonly contexts: readonly Context[];
    readonly overrides: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly default_configs: Readonly<Record<string, unknown>>;
  };
  readonly context_used: Readonly<Record<string, unknown>>;
  readonly payment_methods: readonly Method[];
}
interface E1Body {
  readonly payment_methods_enabled: readonly {
    readonly payment_method: string;
    readonly payment_method_type: string;
    readonly card_networks?: readonly string[] | null;
  }[];
  readonly intent_data: Record<string, unknown>;
}

const readBody = (path: string): unknown =>
  (JSON.parse(readFileSync(new URL(path, fixtures), "utf8")) as { body: unknown }).body;
const e2 = readBody("sdk-config-1.json") as SdkConfigBody;
const e1 = readBody("cards/payment-methods.json") as E1Body;

const json = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: {},
  body: JSON.stringify(body),
});

// ---- the reference: what the recorded config says is required for a (connector, type, country, mandate) ----

const ids = e2.context_used;
const CARD_PREFIX = "payment_method_data.card.";

function evaluate(query: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { contexts, overrides, default_configs: defaults } = e2.raw_configs;
  const flat: Record<string, unknown> = { ...defaults };
  const matching = contexts
    .map((context, index) => ({ context, index }))
    .filter(({ context }) => Object.entries(context.condition).every(([k, v]) => query[k] === v))
    .sort((a, b) => a.context.priority - b.context.priority || a.index - b.index);
  for (const { context } of matching) {
    for (const id of context.override_with_keys) {
      for (const [key, value] of Object.entries(overrides[id] ?? {})) {
        if (key in flat) flat[key] = value;
      }
    }
  }
  return flat;
}

function requiredWritePaths(
  connector: string,
  type: "Credit" | "Debit",
  country: string,
  mandate: "mandate" | "non_mandate",
  hasIntentEmail: boolean,
): Set<string> {
  const flat = evaluate({
    connector,
    payment_method: "Card",
    payment_method_type: type,
    country,
    mandate_type: mandate,
    profile_id: ids["profile_id"],
    processor_merchant_id: ids["processor_merchant_id"],
    organization_id: ids["organization_id"],
    provider_merchant_id: ids["provider_merchant_id"],
    always_collect_billing_details_from_wallet_connector: false,
    always_collect_shipping_details_from_wallet_connector: false,
  });
  const paths = new Set<string>();
  for (const [key, value] of Object.entries(flat)) {
    if (!key.startsWith("dynamic_fields.") || !key.endsWith("._is_required") || value !== true) {
      continue;
    }
    const base = key.slice("dynamic_fields.".length, -"._is_required".length);
    const path = flat[`dynamic_fields.${base}._confirm_request_write_path`];
    if (typeof path !== "string" || path.startsWith(CARD_PREFIX)) continue;
    // A root email is never written over the intent's own.
    if (path === "email" && hasIntentEmail) continue;
    paths.add(path);
  }
  return paths;
}

/** Connectors the recorded E2 offers for cards of a wire type, given the networks E1 lists for that type. */
function eligible(type: "credit" | "debit"): string[] {
  const networks = new Set(
    e1.payment_methods_enabled
      .filter((method) => method.payment_method === "card" && method.payment_method_type === type)
      .flatMap((method) => method.card_networks ?? []),
  );
  const found = e2.payment_methods
    .filter((method) => method.payment_method === "card")
    .flatMap((method) => method.payment_method_types)
    .filter((entry) => entry.payment_method_type === type)
    .flatMap((entry) => entry.criteria_rules)
    .filter((rule) => networks.has(rule.criteria_value))
    .flatMap((rule) => rule.eligible_connectors);
  return [...new Set(found)].sort();
}

/** The union over the pairs (type, connector) of the given connectors. */
function referenceFor(
  connectors: readonly string[],
  country: string,
  mandate: "mandate" | "non_mandate",
  hasIntentEmail = false,
): string[] {
  const union = new Set<string>();
  for (const [wire, type] of [
    ["credit", "Credit"],
    ["debit", "Debit"],
  ] as const) {
    for (const connector of eligible(wire)) {
      if (!connectors.includes(connector)) continue;
      for (const path of requiredWritePaths(connector, type, country, mandate, hasIntentEmail)) {
        union.add(path);
      }
    }
  }
  return [...union].sort();
}

// ---- the engine under test ----

function narrowedE2(connectors: readonly string[]): SdkConfigBody {
  const keep = new Set(connectors);
  return {
    ...e2,
    payment_methods: e2.payment_methods.map((method) => ({
      ...method,
      payment_method_types: method.payment_method_types.map((type) => ({
        ...type,
        criteria_rules: type.criteria_rules.map((rule) => ({
          ...rule,
          eligible_connectors: rule.eligible_connectors.filter((name) => keep.has(name)),
        })),
      })),
    })),
  };
}

// A value the config's rules accept, per form field id.
function sampleValues(country: string): Record<string, string> {
  return {
    "billing.address.first_name": "Ada",
    "billing.address.last_name": "Lovelace",
    "billing.address.line1": "1 Main St",
    "billing.address.line2": "Floor 2",
    "billing.address.city": "Springfield",
    "billing.address.state": "CA",
    "billing.address.zip": "10115",
    "billing.address.country": country,
    email: "ada@example.com",
  };
}

interface Started {
  readonly engine: SessionEngine;
  readonly posts: () => Record<string, unknown>[];
}

interface StartOptions {
  readonly isEnforced?: boolean;
  readonly intent?: Record<string, unknown>;
}

async function start(connectors: readonly string[], options: StartOptions = {}): Promise<Started> {
  const e2Response = json(200, narrowedE2(connectors));
  const e1Response = json(200, {
    ...e1,
    intent_data: {
      ...e1.intent_data,
      expires_on: new Date(Date.now() + 600_000).toISOString(),
      ...options.intent,
    },
  });
  const requests: HttpRequest[] = [];
  const result = await createSessionEngine({
    publishableKey: "pk_snd_mock",
    credential: { clientSecret: "pay_mock_cards_secret_MockSecret" }, // gitleaks:allow
    apiBaseUrl: "https://api.example.test",
    locale: "en",
    client: { version: "0.0.0", source: "hyperswitch-web", platform: "web" },
    ports: {
      http: {
        send: (request) => {
          requests.push(request);
          if (request.url.includes("/v1/sdk/configs/")) return Promise.resolve(e2Response);
          if (request.method === "GET") return Promise.resolve(e1Response);
          return Promise.resolve(
            json(200, {
              payment_id: "pay_mock_cards",
              status: "succeeded",
              amount: 6540,
              currency: "USD",
            }),
          );
        },
      },
      clock: {
        now: () => Date.now(),
        setTimeout: (callback, ms) => Number(setTimeout(callback, ms)),
        clearTimeout: (handle) => {
          clearTimeout(Number(handle));
        },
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
    secureInput: {
      collect: () =>
        Promise.resolve(
          ok(
            markSensitive({
              cardNumber: "4242424242424242", // gitleaks:allow
              cardExpiry: { month: "12", year: "30" },
              cardCvc: "123",
            }),
          ),
        ),
    },
    // These cases are not about enforcement unless a test turns it on.
    enforceRequiredFields: options.isEnforced ?? false,
  });
  if (!result.ok) throw new Error("expected the engine to load");
  const { value: engine } = result;
  await vi.waitFor(() => {
    expect(engine.sdkConfig().status).toBe("ready");
  });
  return {
    engine,
    posts: () =>
      requests
        .filter((request) => request.method !== "GET")
        .map((request) => JSON.parse(String(request.body)) as Record<string, unknown>),
  };
}

const SDK_OWNED = new Set([
  "client_secret",
  "payment_method",
  "return_url",
  "browser_info",
  "customer_acceptance",
  "mandate_data",
]);

// Every leaf path of the body the form wrote (everything but the SDK's own keys and the card).
function writtenPaths(body: Record<string, unknown> | undefined): string[] {
  const out: string[] = [];
  const walk = (value: unknown, path: string): void => {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(value)) {
        walk(child, path === "" ? key : `${path}.${key}`);
      }
      return;
    }
    out.push(path);
  };
  for (const [key, value] of Object.entries(body ?? {})) {
    if (!SDK_OWNED.has(key)) walk(value, key);
  }
  return out.filter((path) => !path.startsWith(CARD_PREFIX)).sort();
}

// ---- cases ----

const COUNTRIES = ["US", "DE", "GB", "BR", "IN", "AE", "CA"];
const cardConnectors = [...new Set([...eligible("credit"), ...eligible("debit")])];

describe("the recorded config offers cards through many connectors", () => {
  it("has the connector set the expectations below rely on", () => {
    expect(cardConnectors.length).toBeGreaterThan(30);
    expect(cardConnectors).toContain("stripe");
    expect(cardConnectors).toContain("cybersource");
  });
});

describe("collected fields equal the recorded config's required fields", () => {
  for (const connector of cardConnectors) {
    it(`${connector}, ${COUNTRIES.length} countries`, async () => {
      for (const country of COUNTRIES) {
        const { engine, posts } = await start([connector]);
        const values = markSensitive(sampleValues(country));
        const result = await engine.confirm({ forms: { values } });
        expect(result.status, `${connector} ${country}`).toBe("succeeded");
        expect(writtenPaths(posts()[0]), `${connector} ${country}`).toEqual(
          referenceFor([connector], country, "non_mandate"),
        );
        engine.destroy();
      }
    });
  }
});

describe("the union over every recorded connector", () => {
  it("US: 10 non-card fields, including the root email; DE: 9; stripe alone: 2", async () => {
    const counts: Record<string, number> = {};
    const cases = [
      ["US", cardConnectors, "US"],
      ["DE", cardConnectors, "DE"],
      ["stripe", ["stripe"], "US"],
    ] as const;
    for (const [label, connectors, country] of cases) {
      const { engine, posts } = await start(connectors);
      await engine.confirm({ forms: { values: markSensitive(sampleValues(country)) } });
      const paths = writtenPaths(posts()[0]);
      expect(paths).toEqual(referenceFor(connectors, country, "non_mandate"));
      counts[label] = paths.length;
      if (label === "US") expect(paths).toContain("email");
      engine.destroy();
    }
    expect(counts).toEqual({ US: 10, DE: 9, stripe: 2 });
  });

  it("a mandate payment uses the mandate contexts", async () => {
    const { engine, posts } = await start(cardConnectors, {
      intent: { payment_type: "setup_mandate" },
    });
    await engine.confirm({ forms: { values: markSensitive(sampleValues("US")) } });
    expect(writtenPaths(posts()[0])).toEqual(referenceFor(cardConnectors, "US", "mandate"));
    engine.destroy();
  });

  it("an intent that already has an email: the root email is not collected or overwritten", async () => {
    const { engine, posts } = await start(cardConnectors, {
      intent: { email: "intent@example.com" },
    });
    await engine.confirm({ forms: { values: markSensitive(sampleValues("US")) } });
    expect(posts()[0]).not.toHaveProperty("email");
    expect(writtenPaths(posts()[0])).toEqual(
      referenceFor(cardConnectors, "US", "non_mandate", true),
    );
    engine.destroy();
  });
});

describe("enforcement", () => {
  it("names the first missing field and sends nothing", async () => {
    const { engine, posts } = await start(["cybersource"], { isEnforced: true });
    const values = Object.fromEntries(
      Object.entries(sampleValues("US")).filter(([id]) => id !== "billing.address.city"),
    );
    const result = await engine.confirm({ forms: { values: markSensitive(values) } });
    expect(result.status).toBe("requires_payment_method");
    expect(result.error?.code).toBe("field_required");
    expect(result.error?.field).toBe("billing.address.city");
    expect(posts()).toHaveLength(0);
    engine.destroy();
  });
});

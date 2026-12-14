// The mock backend's billing oracle and derived scenarios, called directly (no browser): create rejects
// billing and shipping, E2 is derived per scenario, and confirm checks the collected billing (doc 24 §10).
import { expect, test } from "../support/csp-guard.js";

import {
  confirmMockPayment,
  createMockPayment,
  createRaw,
  errorOf,
  readMockSdkConfig,
  retrieveMockPayment,
} from "../support/mock-api.js";

const ADDRESS = {
  first_name: "Ada",
  last_name: "Lovelace",
  line1: "1 Main St",
  city: "Berlin",
  zip: "10115",
  country: "DE",
};
// `email: null` leaves the billing email out.
const billing = (address: Record<string, string> = ADDRESS, email: string | null = "a@b.co") => ({
  payment_method_data: {
    card: { card_number: "4242424242424242" },
    billing: { address, ...(email !== null && { email }) },
  },
});
const BILLING = "payment_method_data.billing";

test.describe("create", () => {
  test("rejects billing and shipping, accepts neither", async ({ request }) => {
    for (const field of ["billing", "shipping"]) {
      const response = await createRaw(request, { [field]: { address: { country: "US" } } });
      expect(response.status()).toBe(400);
      expect((await errorOf(response)).code).toBe("IR_06");
    }
    expect((await createRaw(request, {})).status()).toBe(200);
  });
});

test.describe("derived E2", () => {
  interface Rule {
    readonly eligible_connectors: readonly string[];
  }
  interface Method {
    readonly payment_method: string;
    readonly payment_method_types: readonly { readonly criteria_rules: readonly Rule[] }[];
  }
  const cardRuleConnectors = (config: Awaited<ReturnType<typeof readMockSdkConfig>>): string[] => {
    const connectors = (config.payment_methods as readonly Method[])
      .filter((method) => method.payment_method === "card")
      .flatMap((method) => method.payment_method_types)
      .flatMap((type) => type.criteria_rules)
      .flatMap((rule) => rule.eligible_connectors);
    return [...new Set(connectors)].sort();
  };

  test("default scenarios serve a Stripe-only card profile; raw_configs is untouched", async ({
    request,
  }) => {
    const stripe = await readMockSdkConfig(request, await createMockPayment(request, "cards"));
    const all = await readMockSdkConfig(
      request,
      await createMockPayment(request, "cards-all-connectors"),
    );
    expect(cardRuleConnectors(stripe)).toEqual(["stripe"]);
    expect(cardRuleConnectors(all).length).toBeGreaterThan(30);
    expect(stripe.raw_configs).toEqual(all.raw_configs);
  });

  test("the billing scenarios name their connectors", async ({ request }) => {
    const sets: [Parameters<typeof createMockPayment>[1], string[]][] = [
      ["billing-required", ["cybersource"]],
      ["billing-required-customer", ["cybersource"]],
      ["billing-required-root-email", ["bankofamerica"]],
      ["billing-required-multi", ["bambora", "cybersource", "stripe"]],
      ["billing-required-saved", ["cybersource"]],
    ];
    for (const [scenario, connectors] of sets) {
      const config = await readMockSdkConfig(request, await createMockPayment(request, scenario));
      expect(cardRuleConnectors(config), scenario).toEqual(connectors);
    }
  });
});

test.describe("billing-required (cybersource)", () => {
  test("names the first missing path and leaves the payment as it was", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required");
    const first = await confirmMockPayment(request, payment, {});
    expect(first.status()).toBe(400);
    const error = await errorOf(first);
    expect(error.code).toBe("IR_04");
    expect(error.message).toContain(`${BILLING}.address.first_name`);
    const withoutEmail = await confirmMockPayment(request, payment, billing(ADDRESS, null));
    expect((await errorOf(withoutEmail)).message).toContain(`${BILLING}.email`);
    expect((await retrieveMockPayment(request, payment)).status).toBe("requires_payment_method");
  });

  test("a complete body succeeds; the state is optional in DE", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required");
    const response = await confirmMockPayment(request, payment, billing());
    expect(response.status()).toBe(200);
    expect((await retrieveMockPayment(request, payment)).status).toBe("succeeded");
  });

  test("the state is required in the US and when the country is absent", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required");
    const us = { ...ADDRESS, country: "US" };
    const missingState = await confirmMockPayment(request, payment, billing(us));
    expect((await errorOf(missingState)).message).toContain(`${BILLING}.address.state`);
    const noCountry = Object.fromEntries(
      Object.entries(ADDRESS).filter(([key]) => key !== "country"),
    );
    const missingCountry = await confirmMockPayment(request, payment, billing(noCountry));
    expect((await errorOf(missingCountry)).message).toContain(`${BILLING}.address.country`);
    const ok = await confirmMockPayment(request, payment, billing({ ...us, state: "CA" }));
    expect(ok.status()).toBe(200);
  });

  test("a country outside the backend enum is a 422, as is an unknown key", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required");
    for (const address of [
      { ...ADDRESS, country: "XK" },
      { ...ADDRESS, county: "x" },
    ]) {
      const response = await confirmMockPayment(request, payment, billing(address));
      expect(response.status()).toBe(422);
      expect((await errorOf(response)).code).toBe("IR_06");
    }
    const unknownBillingKey = await confirmMockPayment(request, payment, {
      payment_method_data: {
        card: { card_number: "4242424242424242" },
        billing: { address: ADDRESS, email: "a@b.co", name: "Ada" },
      },
    });
    expect(unknownBillingKey.status()).toBe(422);
  });

  test("a top-level billing is not a field the SDK sends", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required");
    const response = await confirmMockPayment(request, payment, { billing: { address: ADDRESS } });
    expect(response.status()).toBe(422);
  });
});

test.describe("other billing scenarios", () => {
  test("root-email (bankofamerica): billing.email is not enough, the root email is", async ({
    request,
  }) => {
    const payment = await createMockPayment(request, "billing-required-root-email");
    const billingEmailOnly = await confirmMockPayment(request, payment, billing());
    expect((await errorOf(billingEmailOnly)).message).toContain("param: email");
    const ok = await confirmMockPayment(request, payment, {
      ...billing(ADDRESS, null),
      email: "a@b.co",
    });
    expect(ok.status()).toBe(200);
  });

  test("customer: the intent's email completes the body", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required-customer");
    const ok = await confirmMockPayment(request, payment, billing(ADDRESS, null));
    expect(ok.status()).toBe(200);
  });

  test("multi: the union of the connectors is required", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required-multi");
    const missing = await confirmMockPayment(request, payment, billing(ADDRESS, null));
    expect((await errorOf(missing)).message).toContain(`${BILLING}.email`);
    expect((await confirmMockPayment(request, payment, billing())).status()).toBe(200);
  });

  test("saved card: billing is required next to the CVC", async ({ request }) => {
    const payment = await createMockPayment(request, "billing-required-saved");
    const saved = {
      payment_token: "mock_payment_token",
      payment_method_data: { card_token: { card_cvc: "123" } },
    };
    const missing = await confirmMockPayment(request, payment, saved);
    expect((await errorOf(missing)).code).toBe("IR_04");
    const ok = await confirmMockPayment(request, payment, {
      ...saved,
      payment_method_data: {
        ...saved.payment_method_data,
        billing: { address: ADDRESS, email: "a@b.co" },
      },
    });
    expect(ok.status()).toBe(200);
  });

  test("the default scenarios do not require billing", async ({ request }) => {
    const payment = await createMockPayment(request, "cards");
    expect((await confirmMockPayment(request, payment, {})).status()).toBe(200);
  });
});

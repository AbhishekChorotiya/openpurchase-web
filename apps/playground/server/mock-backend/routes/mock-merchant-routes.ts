// The routes a merchant's server calls with the secret key: payment create, and the mock's own hooks on a payment.
import { randomBytes } from "node:crypto";

import type { Router } from "express";
import * as z from "zod/mini";

import { MOCK_SECRET_KEY } from "../../playground-constants.ts";
import { fail, invalidApiKey, missingParam, readBody } from "../mock-responses.ts";
import { outcomeOf } from "../confirm/mock-outcomes.ts";
import { isPaymentElementPayment } from "../scenarios/mock-payment-element.ts";
import {
  addPayment,
  cardsModes,
  extraScenarios,
  fixtureOfScenario,
  isPaymentExpired,
  payments,
  respond,
  scenarioOf,
  scenarios,
} from "../mock-store.ts";

const paymentCreateBody = z.looseObject({
  amount: z.optional(z.number()),
  currency: z.optional(z.string()),
  customer_id: z.optional(z.string()),
  session_expiry: z.optional(z.number()),
  return_url: z.optional(z.string()),
  metadata: z.optional(z.looseObject({ mock_scenario: z.optional(z.string()) })),
  // Never accepted by the mock: the SDK collects them (doc 24 §10).
  billing: z.optional(z.unknown()),
  shipping: z.optional(z.unknown()),
});

// The `expired` mock scenario is a cards payment that is already past its expiry.
function resolveScenario(requested: string): { scenario: string; isExpired: boolean } | undefined {
  const isExpired = requested === "expired";
  const scenario = isExpired ? "cards" : requested;
  const isKnown =
    scenarios.has(scenario) || cardsModes.includes(scenario) || extraScenarios.includes(scenario);
  if (!isKnown) return undefined;
  return { scenario, isExpired };
}

const newPaymentId = (): string => `pay_${randomBytes(10).toString("hex")}`;

export function registerMerchantRoutes(router: Router): void {
  // Server-to-server create: the merchant server calls this with the secret key.
  router.post("/payments", (req, res) => {
    if (req.get("api-key") !== MOCK_SECRET_KEY) {
      invalidApiKey(res);
      return;
    }
    const body = readBody(res, paymentCreateBody, req.body);
    if (body === undefined) return;
    const {
      amount,
      currency,
      customer_id: customerId,
      session_expiry: sessionExpiry,
      return_url: returnUrl,
      metadata,
      billing,
      shipping,
    } = body;
    // The owner's rule, enforced for every caller: billing and shipping are collected by the SDK, not set at creation.
    if (billing !== undefined || shipping !== undefined) {
      fail(res, 400, "IR_06", "billing and shipping must not be set when the payment is created");
      return;
    }
    if (amount === undefined) {
      missingParam(res, "amount");
      return;
    }
    if (currency === undefined) {
      missingParam(res, "currency");
      return;
    }
    const resolved = resolveScenario(metadata?.mock_scenario ?? "cards");
    if (resolved === undefined) {
      const names = [...scenarios.keys(), ...cardsModes, ...extraScenarios, "expired"].join(", ");
      fail(res, 422, "IR_06", `mock_scenario must be one of: ${names}`);
      return;
    }
    const { scenario, isExpired } = resolved;
    const id = newPaymentId();
    const payment = addPayment({
      id,
      clientSecret: `${id}_secret_${randomBytes(10).toString("hex")}`,
      scenario,
      isExpired,
      amount,
      currency,
      customerId,
      sessionExpiry,
      returnUrl,
    });
    res.json(respond(scenarioOf(fixtureOfScenario(scenario)).payment, payment).body);
  });

  // The mock's hook to remove method types from the payment's E1 (a merchant disabling a method while a session is open).
  router.post("/payments/:id/mock/unlist", (req, res) => {
    if (req.get("api-key") !== MOCK_SECRET_KEY) {
      invalidApiKey(res);
      return;
    }
    const payment = payments.get(req.params.id);
    const unlisted = readBody(res, z.looseObject({ types: z.optional(z.unknown()) }), req.body);
    if (unlisted === undefined) return;
    const { types } = unlisted;
    if (payment === undefined || !isPaymentElementPayment(payment)) {
      fail(res, 404, "HE_02", "Payment does not exist in our records");
      return;
    }
    if (!Array.isArray(types) || !types.every((type) => typeof type === "string")) {
      missingParam(res, "types");
      return;
    }
    payment.unlisted.clear();
    for (const type of types) payment.unlisted.add(type);
    res.sendStatus(204);
  });

  // The mock's hook for a merchant that confirms on its own server: the payment ends in the scenario's outcome
  // (a redirect or 3DS next action, or a success) before any session opens, as a server-side confirm does.
  router.post("/payments/:id/mock/server-confirm", (req, res) => {
    if (req.get("api-key") !== MOCK_SECRET_KEY) {
      invalidApiKey(res);
      return;
    }
    const payment = payments.get(req.params.id);
    if (payment === undefined) {
      fail(res, 404, "HE_02", "Payment does not exist in our records");
      return;
    }
    if (!isPaymentExpired(payment)) payment.confirmed = outcomeOf(payment);
    res.sendStatus(204);
  });
}

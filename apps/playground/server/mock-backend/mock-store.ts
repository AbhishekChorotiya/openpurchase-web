// The mock backend's state: recorded scenarios, the payments created from them, and the polls started by backend pages.
import { readdirSync, readFileSync } from "node:fs";

import * as z from "zod/mini";

import { RECORDED_RESPONSES } from "../playground-constants.ts";
import { billingScenarios } from "./scenarios/billing-scenarios.ts";
import { paymentElementScenarios } from "./scenarios/payment-element-scenarios.ts";
import { walletScenarios } from "./scenarios/wallet-scenarios.ts";

const ddcModes = ["ddc", "ddc-required", "ddc-timeout"];
const threeDsInvokeModes = [
  "three-ds-invoke-frictionless",
  "three-ds-invoke-challenge",
  // Negative: the ACS page posts poll_status itself.
  "three-ds-invoke-acs-poll",
  // A wallet payment that is challenged after the sheet, with no merchant confirm() carrying it.
  "wallet-three-ds",
];
// Scenarios that reuse a recorded fixture and only differ in the confirm outcome.
// The `sdk-config-*` ones change only what E2 (the SDK config) answers.
const sdkConfigModes = ["sdk-config-error", "sdk-config-malformed", "sdk-config-slow"];
const cardsModes = [
  ...ddcModes,
  ...threeDsInvokeModes,
  "hidden-iframe",
  "iframe-redirect",
  "redirect-inside-popup",
  ...sdkConfigModes,
];
// Same recorded payment as `cards`, but E2 keeps every recorded connector (the others serve Stripe only).
const ALL_CONNECTORS_SCENARIO = "cards-all-connectors";
// Where a scenario's derived E2 is cut: the billing-required* ones name their connectors, `cards-all-connectors` none.
const DEFAULT_CONNECTORS = ["stripe"];
// The payment element ones keep every recorded connector: their pair lists the methods of several connectors.
const connectorsOfScenario = (scenario: string): readonly string[] | undefined =>
  scenario === ALL_CONNECTORS_SCENARIO || paymentElementScenarios.has(scenario)
    ? undefined
    : (billingScenarios.get(scenario)?.connectors ?? DEFAULT_CONNECTORS);
const extraScenarios = [
  ALL_CONNECTORS_SCENARIO,
  ...billingScenarios.keys(),
  ...paymentElementScenarios.keys(),
  ...walletScenarios.keys(),
];
const fixtureOfScenario = (scenario: string): string => {
  if (cardsModes.includes(scenario) || scenario === ALL_CONNECTORS_SCENARIO) return "cards";
  return (
    billingScenarios.get(scenario)?.fixture ??
    paymentElementScenarios.get(scenario)?.fixture ??
    walletScenarios.get(scenario)?.fixture ??
    scenario
  );
};
// Only the fields the mock and capture.ts read or change are typed.
export interface Body {
  [field: string]: unknown;
  payment_id?: string;
  client_secret?: string;
  merchant_id?: string;
  status?: string;
  amount?: number;
  net_amount?: number;
  currency?: string;
  customer_id?: string | null;
  expires_on?: string;
  intent_data?: Record<string, unknown>;
  context_used?: { organization_id?: string };
}

export interface Recorded {
  readonly status: number;
  readonly body: Body;
}

export interface Scenario {
  readonly payment: Recorded;
  readonly paymentMethods: Recorded;
  readonly sessionTokens: Recorded;
  readonly sdkConfig: Recorded;
}

export interface Payment {
  readonly id: string;
  readonly clientSecret: string;
  readonly scenario: string;
  readonly isExpired: boolean;
  readonly amount: number;
  readonly currency: string;
  readonly customerId: string | null;
  readonly expiresAt: number;
  // Method types the merchant removed from E1 after creation (the mock's refresh-removes-a-method hook).
  readonly unlisted: Set<string>;
  // The confirm body's return_url wins over the fixture's.
  returnUrl?: string;
  // Set by a confirm; retrieve then reports the same outcome.
  confirmed?: Outcome;
  // The E3 answers that carried the Apple Pay entry: the first is the mount's, each later one a click's merchant validation.
  appleSessionCalls: number;
}

export interface Outcome {
  readonly status: string;
  readonly next_action?: Record<string, unknown>;
  readonly is_iframe_redirection_enabled?: boolean;
  readonly error_code?: string;
  readonly error_message?: string;
}

// What a poll reports once it completes; each poll is started by a backend page.
interface Poll {
  readonly payment: Payment;
  readonly outcome: Outcome;
  hits: number;
}

interface NewPayment {
  readonly id: string;
  readonly clientSecret: string;
  readonly scenario: string;
  readonly isExpired?: boolean;
  readonly amount?: number | undefined;
  readonly currency?: string | undefined;
  readonly customerId?: string | undefined;
  readonly sessionExpiry?: number | undefined;
  readonly returnUrl?: string | undefined;
}

const DEFAULT_SESSION_EXPIRY_SECONDS = 15 * 60;

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, RECORDED_RESPONSES), "utf8"));
const sdkConfigFile = z.object({ file: z.string() });
const recordedSchema = z.object({ status: z.number(), body: z.record(z.string(), z.unknown()) });
const readRecorded = (path: string): Recorded => recordedSchema.parse(readJson(path));

const scenarios = new Map<string, Scenario>();
const payments = new Map<string, Payment>();
const polls = new Map<string, Poll>();
// The first poll call (the status endpoint, E8) answers pending, so the SDK really polls.
const pendingPolls = 1;

function loadScenarios(): void {
  for (const entry of readdirSync(RECORDED_RESPONSES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    scenarios.set(name, {
      payment: readRecorded(`${name}/payment.json`),
      paymentMethods: readRecorded(`${name}/payment-methods.json`),
      sessionTokens: readRecorded(`${name}/session-tokens.json`),
      // Large and shared between scenarios: the file names the stored config.
      sdkConfig: readRecorded(sdkConfigFile.parse(readJson(`${name}/sdk-config.json`)).file),
    });
  }
  for (const scenario of [...scenarios.keys(), ...extraScenarios]) {
    const id = `pay_mock_${scenario.replaceAll("-", "_")}`;
    addPayment({ id, clientSecret: `${id}_secret_MockSecret`, scenario });
  }
  addPayment({
    id: "pay_mock_expired",
    clientSecret: "pay_mock_expired_secret_MockSecret",
    scenario: "cards",
    isExpired: true,
  });
}

function scenarioOf(name: string): Scenario {
  const scenario = scenarios.get(name);
  if (scenario === undefined) throw new Error(`no recorded scenario: ${name}`);
  return scenario;
}

function addPayment(input: NewPayment): Payment {
  const recorded = scenarioOf(fixtureOfScenario(input.scenario)).payment.body;
  const payment: Payment = {
    ...(input.returnUrl !== undefined && { returnUrl: input.returnUrl }),
    id: input.id,
    clientSecret: input.clientSecret,
    scenario: input.scenario,
    isExpired: input.isExpired ?? false,
    amount: input.amount ?? recorded.amount ?? 0,
    currency: input.currency ?? recorded.currency ?? "USD",
    customerId: input.customerId ?? recorded.customer_id ?? null,
    expiresAt: Date.now() + (input.sessionExpiry ?? DEFAULT_SESSION_EXPIRY_SECONDS) * 1000,
    unlisted: new Set(paymentElementScenarios.get(input.scenario)?.unlisted),
    appleSessionCalls: 0,
  };
  payments.set(payment.id, payment);
  return payment;
}

const isPaymentExpired = (payment: Payment): boolean =>
  payment.isExpired || Date.now() > payment.expiresAt;

// Wallet session data keeps its recorded amounts; only the fields below are spliced in.
function respond(recorded: Recorded, payment: Payment): Recorded {
  const body = structuredClone(recorded.body);
  if (recorded.status !== 200) return { status: recorded.status, body };
  const fields = {
    payment_id: payment.id,
    client_secret: payment.clientSecret,
    amount: payment.amount,
    currency: payment.currency,
    customer_id: payment.customerId,
  };
  for (const [key, value] of Object.entries(fields)) if (key in body) body[key] = value;
  if ("net_amount" in body) {
    // A wallet scenario's charge total is the amount plus the shipping, surcharge or tax it carries.
    const {
      shippingCost = 0,
      surchargeAmount = 0,
      taxAmount = 0,
    } = walletScenarios.get(payment.scenario) ?? {};
    body.net_amount = payment.amount + shippingCost + surchargeAmount + taxAmount;
    if (shippingCost > 0) body["shipping_cost"] = shippingCost;
    if (taxAmount > 0) body["order_tax_amount"] = taxAmount;
    if (surchargeAmount > 0) {
      body["surcharge_details"] = { surcharge_amount: surchargeAmount, tax_amount: 0 };
    }
  }
  if ("expires_on" in body) body.expires_on = new Date(payment.expiresAt).toISOString();
  if (body.intent_data) {
    Object.assign(body.intent_data, fields);
    // Fixtures keep the expiry they were recorded with; a fresh payment must not start expired.
    if ("expires_on" in body.intent_data) {
      body.intent_data["expires_on"] = new Date(payment.expiresAt).toISOString();
    }
  }
  return { status: recorded.status, body };
}

function withOutcome(recorded: Recorded, outcome: Outcome | undefined): Recorded {
  if (outcome === undefined || recorded.status !== 200) return recorded;
  const body: Body = { ...recorded.body, ...outcome };
  // The payment-methods response carries the payment's status in intent_data, which a returning session reads.
  if (recorded.body.intent_data)
    body.intent_data = { ...recorded.body.intent_data, status: outcome.status };
  return { status: recorded.status, body };
}

export {
  addPayment,
  cardsModes,
  connectorsOfScenario,
  ddcModes,
  extraScenarios,
  fixtureOfScenario,
  isPaymentExpired,
  loadScenarios,
  payments,
  pendingPolls,
  polls,
  respond,
  scenarioOf,
  scenarios,
  threeDsInvokeModes,
  withOutcome,
};

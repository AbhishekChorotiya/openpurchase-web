// The mock backend's JSON API: the routes the SDK's controller frame and the merchant server call.
import { randomBytes } from "node:crypto";

import express from "express";
import type { Response, Router } from "express";
import * as z from "zod/mini";

import {
  ACS_ORIGIN,
  MOCK_PUBLISHABLE_KEY,
  MOCK_SECRET_KEY,
  SDK_ORIGIN,
} from "../playground-constants.ts";
import {
  fail,
  findPayment,
  invalidApiKey,
  missingParam,
  readBody,
  send,
  sendExpired,
} from "./mock-responses.ts";
import { registerPmSessionRoutes } from "./mock-pm-session.ts";
import { checkAddressShapes, checkRequiredBilling } from "./mock-billing.ts";
import { deriveConnectorOnly } from "./derive-config.ts";
import { checkMethodConfirm } from "./mock-method-oracle.ts";
import {
  checkWalletConfirm,
  isSheetWalletConfirm,
  MOCK_PAYPAL_ORDER_ID,
  withAppleSession,
  withWalletFlags,
} from "./mock-wallet.ts";
import { methodRedirectOutcome, outcomeOf, succeeded } from "./mock-outcomes.ts";
import { isPaymentElementPayment, paymentElementEligibility } from "./mock-payment-element.ts";
import {
  addPayment,
  cardsModes,
  connectorsOfScenario,
  extraScenarios,
  fixtureOfScenario,
  isPaymentExpired,
  payments,
  pendingPolls,
  polls,
  respond,
  scenarioOf,
  scenarios,
  threeDsInvokeModes,
} from "./mock-store.ts";
import type { Payment, Recorded } from "./mock-store.ts";

// Only these paths get CORS and the catch-all 404; everything else is the page or `/api`.
// The payment-method session routes live under another version segment (`/v2`), so they are named by their resource.
export const backendPaths = [
  "/payments",
  "/v1",
  "/poll",
  /^\/v\d+\/payment-method-sessions(?:\/.*)?$/,
];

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

const sessionTokensBody = z.looseObject({
  payment_id: z.optional(z.string()),
  client_secret: z.optional(z.string()),
  wallets: z.optional(z.unknown()),
});

const postSessionTokensBody = z.looseObject({
  client_secret: z.optional(z.string()),
  payment_method: z.optional(z.unknown()),
  payment_method_type: z.optional(z.unknown()),
});

const postSessionWallets = ["paypal"];

const confirmBody = z.looseObject({
  client_secret: z.optional(z.string()),
  payment_method: z.optional(z.string()),
  payment_method_type: z.optional(z.unknown()),
  payment_experience: z.optional(z.unknown()),
  connector: z.optional(z.unknown()),
  payment_method_data: z.optional(
    z.looseObject({
      card: z.optional(z.unknown()),
      card_token: z.optional(z.looseObject({ card_cvc: z.optional(z.unknown()) })),
      billing: z.optional(z.unknown()),
    }),
  ),
  payment_token: z.optional(z.unknown()),
  return_url: z.optional(z.unknown()),
});
type ConfirmBody = z.output<typeof confirmBody>;

const savedCardSchema = z.looseObject({
  payment_token: z.optional(z.string()),
  requires_cvv: z.optional(z.boolean()),
  payment_method_data: z.optional(
    z.looseObject({
      card: z.optional(
        z.looseObject({
          expiry_month: z.optional(z.string()),
          expiry_year: z.optional(z.string()),
        }),
      ),
    }),
  ),
});
type SavedCard = z.output<typeof savedCardSchema>;

const authenticationBody = z.looseObject({
  client_secret: z.optional(z.string()),
  device_channel: z.optional(z.string()),
  threeds_method_comp_ind: z.optional(z.string()),
});
type AuthenticationBody = z.output<typeof authenticationBody>;

// doc 10 §4: the fields the SDK may send; the real backend rejects any other key with IR_06.
const confirmKeys = new Set([
  "client_secret",
  "payment_method",
  "payment_method_type",
  "payment_method_data",
  "payment_token",
  "payment_experience",
  "shipping",
  "email",
  "customer",
  "description",
  "return_url",
  "browser_info",
  "customer_acceptance",
  "mandate_data",
  "threeds_method_comp_ind",
  "retry_action",
]);

const methodIndicators = ["Y", "N", "U"];

function savedCardOf(payment: Payment, token: string): SavedCard | undefined {
  const recorded = scenarioOf(fixtureOfScenario(payment.scenario)).paymentMethods.body;
  const cards = z.parse(z.array(savedCardSchema), recorded["customer_payment_methods"] ?? []);
  return cards.find((card) => card.payment_token === token);
}

// A card is usable through the last day of its expiry month.
function isCardExpired(card: SavedCard): boolean {
  const { expiry_month: month, expiry_year: year } = card.payment_method_data?.card ?? {};
  return Date.now() >= Date.UTC(Number(year), Number(month), 1);
}

// Returns false after it has answered with an error.
function checkSavedCard(res: Response, payment: Payment, body: ConfirmBody): boolean {
  const token = body.payment_token;
  const card = typeof token === "string" ? savedCardOf(payment, token) : undefined;
  if (card === undefined) {
    fail(res, 400, "HE_02", "Saved payment method does not exist in our records");
    return false;
  }
  if (isCardExpired(card)) {
    fail(res, 400, "IR_07", "The saved card has expired");
    return false;
  }
  if (
    card.requires_cvv === true &&
    typeof body.payment_method_data?.card_token?.card_cvc !== "string"
  ) {
    missingParam(res, "payment_method_data.card_token.card_cvc");
    return false;
  }
  return true;
}

// A non-card method of a payment element scenario: the oracle checks the body, the customer is sent to the method's page.
function confirmMethod(res: Response, payment: Payment, body: ConfirmBody): void {
  const type = checkMethodConfirm(res, payment, body);
  if (type === undefined || !checkAddressShapes(res, body)) return;
  if (typeof body.return_url === "string") payment.returnUrl = body.return_url;
  if (!isPaymentExpired(payment)) payment.confirmed = methodRedirectOutcome(payment, type);
  send(res, payment, "payment");
}

// Returns false after it has answered with an error.
function checkAuthenticationBody(res: Response, body: AuthenticationBody, isE6: boolean): boolean {
  if (isE6 && body.device_channel !== "BRW") {
    missingParam(res, "device_channel");
    return false;
  }
  if (!methodIndicators.includes(body.threeds_method_comp_ind ?? "")) {
    missingParam(res, "threeds_method_comp_ind");
    return false;
  }
  return true;
}

// The `expired` mock scenario is a cards payment that is already past its expiry.
function resolveScenario(requested: string): { scenario: string; isExpired: boolean } | undefined {
  const isExpired = requested === "expired";
  const scenario = isExpired ? "cards" : requested;
  const isKnown =
    scenarios.has(scenario) || cardsModes.includes(scenario) || extraScenarios.includes(scenario);
  if (!isKnown) return undefined;
  return { scenario, isExpired };
}

const SDK_CONFIG_SLOW_MS = 3000;

// The recorded E2 lists every connector of the sandbox profile; a scenario serves the subset its card profile has.
function sdkConfigOf(payment: Payment): Recorded {
  const pair = paymentElementEligibility(payment);
  if (pair !== undefined) return pair;
  const recorded = scenarioOf(fixtureOfScenario(payment.scenario)).sdkConfig;
  const connectors = connectorsOfScenario(payment.scenario);
  return connectors === undefined ? recorded : deriveConnectorOnly(recorded, connectors);
}

function sendSdkConfig(res: Response, payment: Payment): void {
  const recorded = sdkConfigOf(payment);
  switch (payment.scenario) {
    case "sdk-config-error":
      fail(res, 500, "HE_00", "Something went wrong");
      return;
    case "sdk-config-malformed":
      res.json({});
      return;
    case "sdk-config-slow":
      setTimeout(() => {
        res.status(recorded.status).json(recorded.body);
      }, SDK_CONFIG_SLOW_MS);
      return;
    default:
      res.status(recorded.status).json(recorded.body);
  }
}

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

// An empty list asks for every wallet of the profile, like the backend.
function filterWallets(body: Recorded["body"], wallets: string[] | undefined): Recorded["body"] {
  const tokens = body["session_token"];
  if (!Array.isArray(tokens) || wallets === undefined || wallets.length === 0) return body;
  return {
    ...body,
    session_token: tokens.filter((entry: { wallet_name?: string }) =>
      wallets.includes(entry.wallet_name ?? ""),
    ),
  };
}

const newPaymentId = (): string => `pay_${randomBytes(10).toString("hex")}`;

export function registerApiRoutes(router: Router): void {
  // CORS for the SDK's controller frame, which makes the API calls.
  router.use(backendPaths, (req, res, next) => {
    if (req.get("origin") === SDK_ORIGIN) res.set("Access-Control-Allow-Origin", SDK_ORIGIN);
    if (req.method !== "OPTIONS") {
      next();
      return;
    }
    res.set({
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": req.get("access-control-request-headers") ?? "",
    });
    res.sendStatus(204);
  });
  router.use(backendPaths, express.json());
  registerPmSessionRoutes(router);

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

  router.post("/payments/session_tokens", (req, res) => {
    const body = readBody(res, sessionTokensBody, req.body);
    if (body === undefined) return;
    const { payment_id: paymentId = "", client_secret: clientSecret, wallets } = body;
    const payment = findPayment(req, res, paymentId, clientSecret);
    if (payment === undefined) return;
    if (!isIdList(wallets)) {
      missingParam(res, "wallets");
      return;
    }
    send(res, payment, "sessionTokens", (responseBody) =>
      withAppleSession(withWalletFlags(filterWallets(responseBody, wallets), payment), payment),
    );
  });

  // E9: the order a wallet sheet needs before it can open (PayPal), as an `invoke_sdk_client` next action.
  router.post("/payments/:id/post_session_tokens", (req, res) => {
    const body = readBody(res, postSessionTokensBody, req.body);
    if (body === undefined) return;
    const payment = findPayment(req, res, req.params.id, body.client_secret);
    if (payment === undefined) return;
    if (
      body.payment_method !== "wallet" ||
      typeof body.payment_method_type !== "string" ||
      !postSessionWallets.includes(body.payment_method_type)
    ) {
      missingParam(res, "payment_method_type");
      return;
    }
    if (isPaymentExpired(payment)) {
      sendExpired(res);
      return;
    }
    res.json({
      payment_id: payment.id,
      status: "requires_confirmation",
      next_action: {
        type: "invoke_sdk_client",
        next_action_data: { next_action: "confirm", order_id: MOCK_PAYPAL_ORDER_ID },
      },
    });
  });

  router.get("/v1/sdk/configs/:platform/sdk_config.json", (req, res) => {
    const clientSecret = req.query["client_secret"];
    if (typeof clientSecret !== "string") {
      missingParam(res, "client_secret");
      return;
    }
    const paymentId = clientSecret.split("_secret_")[0] ?? "";
    // Like the real backend, E2 does not check the secret or the expiry: any payment that exists gets the config.
    const payment = findPayment(req, res, paymentId, clientSecret, { checkSecret: false });
    if (payment === undefined) return;
    sendSdkConfig(res, payment);
  });

  router.get("/payments/:id/client", (req, res) => {
    send(res, findPayment(req, res, req.params.id, req.query["client_secret"]), "paymentMethods");
  });

  // Card payments only, new or saved. The body is checked for shape; card values are never read or logged.
  router.post("/payments/:id/confirm", (req, res) => {
    const body = readBody(res, confirmBody, req.body);
    if (body === undefined) return;
    const { client_secret: clientSecret, payment_method: method, return_url: returnUrl } = body;
    const payment = findPayment(req, res, req.params.id, clientSecret);
    if (payment === undefined) return;
    // The wallet sheet's confirm; the payment element's wallet methods (redirects) go through `confirmMethod`.
    const isSheetWallet = isSheetWalletConfirm(body);
    // `connector` is a wallet's: the SDK names the connector of the E3 entry it opened the sheet with.
    const unknownKey = Object.keys(body).find(
      (key) => !confirmKeys.has(key) && !(isSheetWallet && key === "connector"),
    );
    if (unknownKey !== undefined) {
      fail(res, 422, "IR_06", `Json deserialize error: unknown field \`${unknownKey}\``);
      return;
    }
    if (isSheetWallet) {
      if (!checkWalletConfirm(res, payment, body) || !checkAddressShapes(res, body)) {
        return;
      }
      if (typeof returnUrl === "string") payment.returnUrl = returnUrl;
      if (!isPaymentExpired(payment)) payment.confirmed = outcomeOf(payment);
      send(res, payment, "payment");
      return;
    }
    if (method !== "card" && isPaymentElementPayment(payment)) {
      confirmMethod(res, payment, body);
      return;
    }
    const data = body.payment_method_data;
    const isSaved = body.payment_token !== undefined;
    const hasNewCard = typeof data?.card === "object" && data.card !== null;
    if (method !== "card" || (!isSaved && !hasNewCard)) {
      missingParam(res, "payment_method_data.card");
      return;
    }
    if (isSaved && !checkSavedCard(res, payment, body)) return;
    // Collected billing: shape and country enum for every confirm, required paths for the billing-required* scenarios.
    if (!checkAddressShapes(res, body)) return;
    if (!checkRequiredBilling(res, payment, body)) return;
    if (typeof returnUrl === "string") payment.returnUrl = returnUrl;
    if (!isPaymentExpired(payment)) payment.confirmed = outcomeOf(payment);
    send(res, payment, "payment");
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

  // E6: a challenged payment gets the ACS page (another origin); the others are frictionless.
  router.post("/payments/:id/3ds/authentication", (req, res) => {
    const body = readBody(res, authenticationBody, req.body);
    if (body === undefined) return;
    const payment = findPayment(req, res, req.params.id, body.client_secret);
    if (payment === undefined) return;
    if (!threeDsInvokeModes.includes(payment.scenario)) {
      fail(res, 400, "IR_07", "3DS authentication is not available for this payment");
      return;
    }
    if (!checkAuthenticationBody(res, body, true)) return;
    if (isPaymentExpired(payment)) {
      sendExpired(res);
      return;
    }
    const isChallenge = payment.scenario !== "three-ds-invoke-frictionless";
    res.json({
      trans_status: isChallenge ? "C" : "Y",
      three_dsserver_trans_id: "mock-3ds-server-trans-id",
      acs_trans_id: "mock-acs-trans-id",
      ...(isChallenge && {
        acs_url: `${ACS_ORIGIN}/mock-acs?payment_id=${encodeURIComponent(payment.id)}`,
        challenge_request: "eyJtb2NrIjoiY3JlcSJ9",
        challenge_request_key: "creq",
      }),
    });
  });

  // E7: the method has run, the payment settles.
  router.post("/payments/:id/complete_authorize", (req, res) => {
    const body = readBody(res, authenticationBody, req.body);
    if (body === undefined) return;
    const payment = findPayment(req, res, req.params.id, body.client_secret);
    if (payment === undefined) return;
    if (payment.scenario !== "hidden-iframe") {
      fail(res, 400, "IR_07", "The payment is not waiting for authorization");
      return;
    }
    if (!checkAuthenticationBody(res, body, false)) return;
    if (!isPaymentExpired(payment)) payment.confirmed = succeeded;
    send(res, payment, "payment");
  });

  // E8: authenticated by the api-key only; unknown ids are a 200 `not_found`, like the backend.
  router.get("/poll/status/:pollId", (req, res) => {
    if (req.get("api-key") !== MOCK_PUBLISHABLE_KEY) {
      invalidApiKey(res);
      return;
    }
    const pollId = req.params.pollId;
    const poll = polls.get(pollId);
    if (poll === undefined) {
      res.json({ poll_id: pollId, status: "not_found" });
      return;
    }
    poll.hits += 1;
    const isDone = poll.hits > pendingPolls;
    if (isDone) poll.payment.confirmed = poll.outcome;
    res.json({ poll_id: pollId, status: isDone ? "completed" : "pending" });
  });

  router.get("/payments/:id", (req, res) => {
    send(res, findPayment(req, res, req.params.id, req.query["client_secret"]), "payment");
  });
}

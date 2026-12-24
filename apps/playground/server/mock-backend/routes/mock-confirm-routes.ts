// The confirm route: a new or saved card, a wallet sheet's payment, or a method of the payment element.
import type { Response, Router } from "express";
import * as z from "zod/mini";

import { fail, findPayment, missingParam, readBody, send } from "../mock-responses.ts";
import { checkAddressShapes, checkRequiredBilling } from "../confirm/mock-billing.ts";
import { checkMethodConfirm } from "../confirm/mock-method-oracle.ts";
import { checkWalletConfirm, isSheetWalletConfirm } from "../confirm/mock-wallet.ts";
import { methodRedirectOutcome, outcomeOf } from "../confirm/mock-outcomes.ts";
import { isPaymentElementPayment } from "../scenarios/mock-payment-element.ts";
import { fixtureOfScenario, isPaymentExpired, scenarioOf } from "../mock-store.ts";
import type { Outcome, Payment } from "../mock-store.ts";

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

// How an accepted confirm ends: the return_url is stored, an unexpired payment takes the outcome, and the payment is answered.
function settle(res: Response, payment: Payment, body: ConfirmBody, outcome: Outcome): void {
  if (typeof body.return_url === "string") payment.returnUrl = body.return_url;
  if (!isPaymentExpired(payment)) payment.confirmed = outcome;
  send(res, payment, "payment");
}

// A non-card method of a payment element scenario: the oracle checks the body, the customer is sent to the method's page.
function confirmMethod(res: Response, payment: Payment, body: ConfirmBody): void {
  const type = checkMethodConfirm(res, payment, body);
  if (type === undefined || !checkAddressShapes(res, body)) return;
  settle(res, payment, body, methodRedirectOutcome(payment, type));
}

function confirmSheetWallet(res: Response, payment: Payment, body: ConfirmBody): void {
  if (!checkWalletConfirm(res, payment, body) || !checkAddressShapes(res, body)) return;
  settle(res, payment, body, outcomeOf(payment));
}

// New or saved card. The body is checked for shape; card values are never read or logged.
function confirmCard(res: Response, payment: Payment, body: ConfirmBody): void {
  const data = body.payment_method_data;
  const isSaved = body.payment_token !== undefined;
  const hasNewCard = typeof data?.card === "object" && data.card !== null;
  if (body.payment_method !== "card" || (!isSaved && !hasNewCard)) {
    missingParam(res, "payment_method_data.card");
    return;
  }
  if (isSaved && !checkSavedCard(res, payment, body)) return;
  // Collected billing: shape and country enum for every confirm, required paths for the billing-required* scenarios.
  if (!checkAddressShapes(res, body)) return;
  if (!checkRequiredBilling(res, payment, body)) return;
  settle(res, payment, body, outcomeOf(payment));
}

export function registerConfirmRoutes(router: Router): void {
  router.post("/payments/:id/confirm", (req, res) => {
    const body = readBody(res, confirmBody, req.body);
    if (body === undefined) return;
    const payment = findPayment(req, res, {
      paymentId: req.params.id,
      clientSecret: body.client_secret,
    });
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
    if (isSheetWallet) confirmSheetWallet(res, payment, body);
    else if (body.payment_method !== "card" && isPaymentElementPayment(payment)) {
      confirmMethod(res, payment, body);
    } else confirmCard(res, payment, body);
  });
}

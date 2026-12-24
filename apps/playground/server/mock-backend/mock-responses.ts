// Error bodies and the recorded-response sender shared by the API and page routes.
import type { Request, Response } from "express";
import * as z from "zod/mini";

import { MOCK_PUBLISHABLE_KEY } from "../playground-constants.ts";
import { isPaymentMethodSessionToken } from "./mock-sdk-authorization.ts";
import { paymentElementListing } from "./scenarios/mock-payment-element.ts";
import {
  fixtureOfScenario,
  isPaymentExpired,
  payments,
  respond,
  scenarioOf,
  withOutcome,
} from "./mock-store.ts";
import type { Payment, Recorded, Scenario } from "./mock-store.ts";

function errorBody(code: string, message: string) {
  return { error: { type: "invalid_request", message, code } };
}

const expired: Recorded = {
  status: 400,
  body: errorBody("IR_08", "The provided client_secret has expired"),
};

export function fail(res: Response, status: number, code: string, message = ""): void {
  res.status(status).json(errorBody(code, message));
}

// Parses a JSON request body, or answers 400 and returns undefined.
export function readBody<S extends z.ZodMiniType>(
  res: Response,
  schema: S,
  body: unknown,
): z.output<S> | undefined {
  const parsed = z.safeParse(schema, body ?? {});
  if (parsed.success) return parsed.data;
  fail(res, 400, "IR_06", "The request body has the wrong shape");
  return undefined;
}

export function invalidApiKey(res: Response): void {
  fail(res, 401, "IR_01", "API key not provided or invalid API key used");
}

export function missingParam(res: Response, field: string): void {
  fail(res, 400, "IR_04", `Missing required param: ${field}`);
}

export function sendExpired(res: Response): void {
  res.status(expired.status).json(expired.body);
}

export function sendInvalidReturnUrl(res: Response): void {
  res.status(400).type("text").send("Invalid return_url");
}

interface PaymentLookup {
  readonly paymentId: string;
  readonly clientSecret: unknown;
  readonly checkSecret?: boolean;
}

export function findPayment(
  req: Request,
  res: Response,
  { paymentId, clientSecret, checkSecret = true }: PaymentLookup,
): Payment | undefined {
  // A payment-method session's token is the other scope: the backend refuses it on a payment's routes.
  if (
    req.get("api-key") !== MOCK_PUBLISHABLE_KEY ||
    isPaymentMethodSessionToken(req.get("authorization"))
  ) {
    invalidApiKey(res);
    return undefined;
  }
  const payment = payments.get(paymentId);
  if (payment === undefined) {
    fail(res, 404, "HE_02", "Payment does not exist in our records");
    return undefined;
  }
  if (checkSecret && clientSecret !== payment.clientSecret) {
    const message =
      "The client_secret provided does not match the client_secret associated with the Payment";
    fail(res, 400, "IR_09", message);
    return undefined;
  }
  return payment;
}

export function send(
  res: Response,
  payment: Payment | undefined,
  call: keyof Scenario,
  shape: (body: Recorded["body"]) => Recorded["body"] = (body) => body,
): void {
  if (payment === undefined) return;
  const scenario = scenarioOf(fixtureOfScenario(payment.scenario));
  const recorded =
    call === "paymentMethods"
      ? (paymentElementListing(payment) ?? scenario.paymentMethods)
      : scenario[call];
  const { status, body } = isPaymentExpired(payment)
    ? expired
    : withOutcome(respond(recorded, payment), payment.confirmed);
  res.status(status).json(status === 200 ? shape(body) : body);
}

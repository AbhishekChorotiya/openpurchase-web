// The routes behind 3DS: the authentication (E6), the complete authorize (E7) and the poll status (E8).
import type { Response, Router } from "express";
import * as z from "zod/mini";

import { ACS_ORIGIN, MOCK_PUBLISHABLE_KEY } from "../../playground-constants.ts";
import {
  fail,
  findPayment,
  invalidApiKey,
  missingParam,
  readBody,
  send,
  sendExpired,
} from "../mock-responses.ts";
import { succeeded } from "../confirm/mock-outcomes.ts";
import { isPaymentExpired, pendingPolls, polls, threeDsInvokeModes } from "../mock-store.ts";

const authenticationBody = z.looseObject({
  client_secret: z.optional(z.string()),
  device_channel: z.optional(z.string()),
  threeds_method_comp_ind: z.optional(z.string()),
});
type AuthenticationBody = z.output<typeof authenticationBody>;

const methodIndicators = ["Y", "N", "U"];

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

export function registerAuthenticationRoutes(router: Router): void {
  // E6: a challenged payment gets the ACS page (another origin); the others are frictionless.
  router.post("/payments/:id/3ds/authentication", (req, res) => {
    const body = readBody(res, authenticationBody, req.body);
    if (body === undefined) return;
    const payment = findPayment(req, res, {
      paymentId: req.params.id,
      clientSecret: body.client_secret,
    });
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
    const payment = findPayment(req, res, {
      paymentId: req.params.id,
      clientSecret: body.client_secret,
    });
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
}

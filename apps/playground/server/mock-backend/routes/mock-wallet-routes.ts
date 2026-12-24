// The wallet routes of a payment: the session tokens (E3) and the order a sheet needs before it opens (E9).
import type { Router } from "express";
import * as z from "zod/mini";

import { findPayment, missingParam, readBody, send, sendExpired } from "../mock-responses.ts";
import { MOCK_PAYPAL_ORDER_ID, withAppleSession, withWalletFlags } from "../confirm/mock-wallet.ts";
import { isPaymentExpired } from "../mock-store.ts";
import type { Recorded } from "../mock-store.ts";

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

export function registerWalletRoutes(router: Router): void {
  router.post("/payments/session_tokens", (req, res) => {
    const body = readBody(res, sessionTokensBody, req.body);
    if (body === undefined) return;
    const { payment_id: paymentId = "", client_secret: clientSecret, wallets } = body;
    const payment = findPayment(req, res, { paymentId, clientSecret });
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
    const payment = findPayment(req, res, {
      paymentId: req.params.id,
      clientSecret: body.client_secret,
    });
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
}

// The mock's v2 payment-method session routes (create, retrieve, confirm = tokenize), served only under the configured
// prefix. Built from the pinned v2 spec (tag 2026.12.04.0) and the backend code, not recorded from a deployment.
// SECURITY: messages name keys, never the card values a tokenize sent; nothing here logs a body.
import { randomBytes } from "node:crypto";

import type { Request, Response, Router } from "express";
import * as z from "zod/mini";

import {
  MOCK_PROFILE_ID,
  MOCK_PUBLISHABLE_KEY,
  MOCK_SECRET_KEY,
  PM_SESSION_PREFIX,
} from "../../playground-constants.ts";
import { fail, invalidApiKey, readBody } from "../mock-responses.ts";
import { decodeSdkAuthorization, encodeSdkAuthorization } from "../mock-sdk-authorization.ts";

const STORAGES = ["persistent", "volatile"] as const;
type StorageKind = (typeof STORAGES)[number];

const DEFAULT_EXPIRES_IN_SECONDS = 900;
const REDACTED = "CLIENT_SECRET_REDACTED";

interface CardSummary {
  readonly last4: string;
  readonly network: string | undefined;
  readonly isin: string;
  readonly month: string;
  readonly year: string;
  readonly holder: string | undefined;
}

interface PmSession {
  readonly id: string;
  readonly clientSecret: string;
  readonly storageType: StorageKind;
  readonly customerId: string | undefined;
  expiresAt: number;
  // What `associated_payment_methods` holds: a confirm REPLACES them with the token it made.
  tokens: string[];
  card?: CardSummary;
  // What stuck at the last confirm.
  storage: StorageKind;
}

const sessions = new Map<string, PmSession>();

const sessionCreateBody = z.looseObject({
  storage_type: z.enum(STORAGES),
  customer_id: z.optional(z.string()),
  expires_in: z.optional(z.number()),
});

const acceptance = z.strictObject({
  acceptance_type: z.enum(["online", "offline"]),
  accepted_at: z.optional(z.string()),
  online: z.optional(
    z.strictObject({ ip_address: z.optional(z.string()), user_agent: z.string() }),
  ),
});

const confirmBody = z.looseObject({
  payment_method_type: z.literal("card"),
  payment_method_subtype: z.optional(z.enum(["credit", "debit"])),
  payment_method_data: z.looseObject({
    card: z.looseObject({
      card_number: z.string(),
      card_exp_month: z.string(),
      card_exp_year: z.string(),
      card_cvc: z.optional(z.string()),
      card_holder_name: z.optional(z.string()),
    }),
    billing: z.optional(z.unknown()),
  }),
  customer_acceptance: z.optional(acceptance),
});

const NETWORKS: readonly (readonly [RegExp, string])[] = [
  [/^4/, "Visa"],
  [/^(5[1-5]|2[2-7])/, "Mastercard"],
  [/^3[47]/, "AmericanExpress"],
];

function summaryOf(card: z.output<typeof confirmBody>["payment_method_data"]["card"]): CardSummary {
  const digits = card.card_number.replaceAll(/\D/g, "");
  return {
    last4: digits.slice(-4),
    network: NETWORKS.find(([pattern]) => pattern.test(digits))?.[1],
    isin: digits.slice(0, 6),
    month: card.card_exp_month,
    year: card.card_exp_year,
    holder: card.card_holder_name,
  };
}

// What the real response carries for the stored card: more than the SDK may pass on (holder name, ISIN, fingerprint), so a
// reader that forwarded the body would show.
function cardBody(card: CardSummary): Record<string, unknown> {
  return {
    last4_digits: card.last4,
    ...(card.network !== undefined && { card_network: card.network }),
    card_isin: card.isin,
    card_type: "credit",
    expiry_month: card.month,
    expiry_year: card.year,
    card_holder_name: card.holder,
    card_fingerprint: "fp_mock_fingerprint_marker",
    saved_to_locker: true,
  };
}

function sessionBody(
  session: PmSession,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: session.id,
    expires_at: new Date(session.expiresAt).toISOString(),
    client_secret: REDACTED,
    storage_type: session.storage,
    keep_alive: false,
    associated_payment_methods: session.tokens.map((data) => ({
      payment_method_token: { type: "payment_method_session_token", data },
    })),
    ...extra,
  };
}

const isExpired = (session: PmSession): boolean => Date.now() >= session.expiresAt;

// The `SdkAuthorizationAuth` of the backend: the token must name this session, with its secret, key and profile. Every
// failure is the same 401 `IR_01` (distinct messages are a backend ask); an expired session is a 404 `IR_37`. Returns
// undefined after it has answered.
function authorize(req: Request, res: Response, id: string): PmSession | undefined {
  const fields = decodeSdkAuthorization(req.get("authorization"));
  const named = fields?.get("payment_method_session_id");
  const session = named === undefined ? undefined : sessions.get(named);
  if (
    session?.id !== id ||
    fields?.get("publishable_key") !== MOCK_PUBLISHABLE_KEY ||
    fields.get("profile_id") !== MOCK_PROFILE_ID ||
    fields.get("client_secret") !== session.clientSecret
  ) {
    invalidApiKey(res);
    return undefined;
  }
  if (isExpired(session)) {
    fail(res, 404, "IR_37", "payment methods session does not exist or has expired");
    return undefined;
  }
  return session;
}

const base = `/${PM_SESSION_PREFIX}/payment-method-sessions`;
// Any other version segment: the router has no such route, so there is no error envelope (the SDK reads that as a wrong prefix).
const OTHER_PREFIX = /^\/v\d+\/payment-method-sessions(?:\/|$)/;

export function registerPmSessionRoutes(router: Router): void {
  router.use((req, res, next) => {
    if (OTHER_PREFIX.test(req.path) && !req.path.startsWith(base)) {
      res.sendStatus(404);
      return;
    }
    next();
  });

  // Server-to-server create: the merchant server calls this with the secret key.
  router.post(base, (req, res) => {
    if (req.get("api-key") !== MOCK_SECRET_KEY) {
      invalidApiKey(res);
      return;
    }
    const body = readBody(res, sessionCreateBody, req.body);
    if (body === undefined) return;
    const id = `mock_pms_${randomBytes(10).toString("hex")}`;
    const session: PmSession = {
      id,
      clientSecret: `cs_${randomBytes(16).toString("hex")}`,
      storageType: body.storage_type,
      storage: body.storage_type,
      customerId: body.customer_id,
      expiresAt: Date.now() + (body.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS) * 1000,
      tokens: [],
    };
    sessions.set(id, session);
    res.json({
      ...sessionBody(session),
      client_secret: session.clientSecret,
      ...(session.customerId !== undefined && { customer_id: session.customerId }),
      sdk_authorization: encodeSdkAuthorization({
        profile_id: MOCK_PROFILE_ID,
        publishable_key: MOCK_PUBLISHABLE_KEY,
        client_secret: session.clientSecret,
        ...(session.customerId !== undefined && { customer_id: session.customerId }),
        payment_method_session_id: id,
      }),
    });
  });

  router.get(`${base}/:id`, (req, res) => {
    const session = authorize(req, res, req.params.id);
    if (session !== undefined) res.json(sessionBody(session));
  });

  // Tokenize. One call, no next action ever (the backend passes no payment to the response). A method is stored `persistent`
  // only when the call carries a customer acceptance AND the session was created `persistent`.
  router.post(`${base}/:id/confirm`, (req, res) => {
    const session = authorize(req, res, req.params.id);
    if (session === undefined) return;
    const body = readBody(res, confirmBody, req.body);
    if (body === undefined) return;
    const card = summaryOf(body.payment_method_data.card);
    if (card.last4.length < 4) {
      fail(res, 422, "IR_06", "The card number is not valid");
      return;
    }
    session.card = card;
    session.storage =
      body.customer_acceptance !== undefined && session.storageType === "persistent"
        ? "persistent"
        : "volatile";
    session.tokens = [`token_${randomBytes(12).toString("hex")}`];
    res.json(
      sessionBody(session, {
        payment_method_data: { card: cardBody(card) },
        card_cvc_token_storage: { is_stored: false },
      }),
    );
  });

  // The mock's hook to end a session on the server: the next call is the backend's 404 `IR_37`, with no wait.
  router.post(`${base}/:id/mock/expire`, (req, res) => {
    if (req.get("api-key") !== MOCK_SECRET_KEY) {
      invalidApiKey(res);
      return;
    }
    const session = sessions.get(req.params.id);
    if (session === undefined) {
      fail(res, 404, "IR_37", "payment methods session does not exist or has expired");
      return;
    }
    session.expiresAt = Date.now();
    res.sendStatus(204);
  });
}

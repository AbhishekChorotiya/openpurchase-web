// The playground's tokenize scenario (a v2 payment-method session) and direct calls to the mock's session routes.
// The keys are the mock's public test constants (apps/playground/server/playground-constants.ts), not credentials.
import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import * as z from "zod/mini";

import { typeInto } from "./card.js";
import { PLAYGROUND } from "./playground.js";

const MOCK_PUBLISHABLE_KEY = "pk_snd_0123456789abcdef0123456789abcdef"; // gitleaks:allow
const MOCK_SECRET_KEY = "snd_mockPlaygroundSecretKey0001"; // gitleaks:allow
const MOCK_PROFILE_ID = "pro_mockPlayground0001";

/** The API version segment the mock serves the session routes under, and the SDK asks for. */
export const SESSION_BASE = `${PLAYGROUND}/v2/payment-method-sessions`;

export interface TokenizeStart {
  readonly storageType?: "persistent" | "volatile";
  readonly customerId?: string;
  /** Seconds until the session expires. */
  readonly expiresIn?: number;
  readonly scenario?: "card" | "billing";
  readonly mode?: "card" | "split";
  /** The session ends on the server before the SDK session starts. */
  readonly expiredBeforeInit?: boolean;
}

const form = (page: Page) => page.locator("#pm-form");

/** Creates a session on the merchant server and starts the SDK session with its `sdkAuthorization`; the card fields are then mounted. */
export async function startTokenize(page: Page, options: TokenizeStart = {}): Promise<void> {
  await page.goto(PLAYGROUND);
  const pm = form(page);
  if (options.storageType !== undefined) {
    await pm.locator("[name=storageType]").selectOption(options.storageType);
  }
  if (options.customerId !== undefined)
    await pm.locator("[name=customerId]").fill(options.customerId);
  if (options.expiresIn !== undefined) {
    await pm.locator("[name=expiresIn]").fill(String(options.expiresIn));
  }
  if (options.scenario !== undefined)
    await pm.locator("[name=scenario]").selectOption(options.scenario);
  if (options.mode !== undefined) await pm.locator("[name=mode]").selectOption(options.mode);
  await pm.locator("#pm-create").click();
  await expect(pm.locator("[name=sdkAuthorization]")).not.toHaveValue("");
  if (options.expiredBeforeInit === true) await expirePageSession(page);
  await initSession(page);
}

/** Ends the session the page holds on the mock's server, as its expiry would: the next call is the backend's `IR_37`. */
export async function expirePageSession(page: Page): Promise<void> {
  const id = decodeToken(await sdkAuthorizationOf(page))["payment_method_session_id"] ?? "";
  const response = await page.request.post(`${SESSION_BASE}/${id}/mock/expire`, {
    headers: { "api-key": MOCK_SECRET_KEY },
  });
  expect(response.status()).toBe(204);
}

/** Calls `initPaymentMethodSession()` with whatever the `sdkAuthorization` input holds. */
export async function initSession(page: Page): Promise<void> {
  await form(page).getByRole("button", { name: "initPaymentMethodSession()" }).click();
}

/** The `sdkAuthorization` the page holds. */
export const sdkAuthorizationOf = (page: Page): Promise<string> =>
  form(page).locator("[name=sdkAuthorization]").inputValue();

export const setSdkAuthorization = (page: Page, token: string): Promise<void> =>
  form(page).locator("[name=sdkAuthorization]").fill(token);

export const sessionReady = (page: Page) => expect(page.locator("#pm-section")).toBeVisible();

export const sessionStatus = (page: Page) => page.locator("#pm-status");
export const sessionEvents = (page: Page) => page.locator("#pm-events");
export const resultPanel = (page: Page) => page.locator("#pm-result");

/** The combined card element's frame of the tokenize scenario. */
export const pmCardFrame = (page: Page) => page.frameLocator("#pm-card iframe");

export const TEST_CARD = { number: "4242424242424242", expiry: "1230", cvc: "123" } as const;

/** Types the test card into the combined card element. */
export async function fillCard(page: Page): Promise<void> {
  const frame = pmCardFrame(page);
  await typeInto(frame, "cardnumber", TEST_CARD.number);
  await typeInto(frame, "exp-date", TEST_CARD.expiry);
  await typeInto(frame, "cvc", TEST_CARD.cvc);
}

/** Types a card into the four split fields. */
export async function fillSplitCard(
  page: Page,
  holder: string,
  number: string = TEST_CARD.number,
): Promise<void> {
  await typeInto(page.frameLocator("#pm-split-name iframe"), "ccname", holder);
  await typeInto(page.frameLocator("#pm-split-number iframe"), "cardnumber", number);
  await typeInto(page.frameLocator("#pm-split-expiry iframe"), "exp-date", TEST_CARD.expiry);
  await typeInto(page.frameLocator("#pm-split-cvc iframe"), "cvc", TEST_CARD.cvc);
}

/** The merchant's decision to pass `consent: "accepted"`. */
export const acceptConsent = (page: Page) => page.locator("#pm-consent").check();

const tokenizedSchema = z.object({
  paymentMethod: z.object({
    type: z.literal("card"),
    token: z.string(),
    storage: z.enum(["persistent", "volatile"]),
    card: z.object({
      brand: z.optional(z.string()),
      last4: z.string(),
      expiryMonth: z.string(),
      expiryYear: z.string(),
    }),
  }),
});
const failedSchema = z.object({ error: z.object({ code: z.string() }) });

/** Clicks `tokenize()` and returns the result panel's JSON once it holds a result. */
export async function tokenize(page: Page): Promise<unknown> {
  await page.locator("#pm-tokenize").click();
  const panel = resultPanel(page);
  await expect(panel).toContainText(/"paymentMethod"|"error"/);
  return JSON.parse((await panel.textContent()) ?? "null");
}

/** The tokenized method of a result, which fails the test when the result is an error. */
export const tokenizedOf = (result: unknown): z.output<typeof tokenizedSchema>["paymentMethod"] =>
  tokenizedSchema.parse(result).paymentMethod;

/** The error code of a failed result. */
export const errorCodeOf = (result: unknown): string => failedSchema.parse(result).error.code;

/** The bodies and headers of the tokenize requests (the session confirm) seen from the page and its frames. */
export function tokenizeRequests(page: Page): {
  readonly bodies: () => unknown[];
  readonly authorizations: () => (string | undefined)[];
  readonly urls: () => string[];
} {
  const bodies: unknown[] = [];
  const authorizations: (string | undefined)[] = [];
  const urls: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "POST" ||
      !/\/payment-method-sessions\/[^/]+\/confirm$/.test(request.url())
    ) {
      return;
    }
    bodies.push(request.postDataJSON());
    authorizations.push(request.headers()["authorization"]);
    urls.push(request.url());
  });
  return { bodies: () => bodies, authorizations: () => authorizations, urls: () => urls };
}

const createdSchema = z.object({
  id: z.string(),
  sdk_authorization: z.string(),
  client_secret: z.string(),
});

export interface MockSession {
  readonly id: string;
  readonly token: string;
  readonly clientSecret: string;
}

/** POST /v2/payment-method-sessions the way the merchant server does (secret key). */
export async function createMockSession(
  request: APIRequestContext,
  extra: Record<string, unknown> = {},
): Promise<MockSession> {
  const response = await request.post(SESSION_BASE, {
    headers: { "api-key": MOCK_SECRET_KEY },
    data: { storage_type: "persistent", ...extra },
  });
  const body = createdSchema.parse(await response.json());
  return { id: body.id, token: body.sdk_authorization, clientSecret: body.client_secret };
}

/** An `sdkAuthorization` as the backend encodes it: `base64(key=value,...)`. */
export const encodeToken = (fields: Readonly<Record<string, string>>): string =>
  Buffer.from(
    Object.entries(fields)
      .map(([key, value]) => `${key}=${value}`)
      .join(","),
  ).toString("base64");

/** The fields of a token that name the session, for building one that is wrong in a single way. */
export const tokenFieldsOf = (session: MockSession): Record<string, string> => ({
  profile_id: MOCK_PROFILE_ID,
  publishable_key: MOCK_PUBLISHABLE_KEY,
  client_secret: session.clientSecret,
  payment_method_session_id: session.id,
});

/** The tokens' decoded fields, for a spec that tampers with one. */
export function decodeToken(token: string): Record<string, string> {
  return Object.fromEntries(
    Buffer.from(token, "base64")
      .toString("utf8")
      .split(",")
      .map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]),
  );
}

/** A call to one of the session's routes with an `Authorization` header. */
export function callSession(
  request: APIRequestContext,
  call: { readonly path: string; readonly token: string | undefined; readonly body?: unknown },
): Promise<APIResponse> {
  const headers = call.token === undefined ? {} : { Authorization: call.token };
  const url = `${PLAYGROUND}${call.path}`;
  return call.body === undefined
    ? request.get(url, { headers })
    : request.post(url, { headers, data: call.body });
}

/** The body a tokenize sends, with the placeholder card. */
export const cardBody = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  payment_method_type: "card",
  payment_method_data: {
    card: {
      card_number: TEST_CARD.number,
      card_exp_month: "12",
      card_exp_year: "2030",
      card_cvc: TEST_CARD.cvc,
      card_holder_name: "Test Customer",
    },
  },
  ...extra,
});

/** Ends a session on the mock's server, as its expiry would: the next call is the backend's `IR_37`. */
export async function expireMockSession(
  request: APIRequestContext,
  session: MockSession,
): Promise<void> {
  const response = await request.post(`${SESSION_BASE}/${session.id}/mock/expire`, {
    headers: { "api-key": MOCK_SECRET_KEY },
  });
  if (!response.ok()) throw new Error(`expire failed: ${response.status()}`);
}

export { MOCK_PUBLISHABLE_KEY };

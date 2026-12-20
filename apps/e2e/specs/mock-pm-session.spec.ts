// The mock backend's v2 payment-method session routes, called directly: what the browser specs rely on. The mock serves only the
// configured prefix, REPLACES the tokens on a confirm, refuses a credential of the other scope in both directions, and stores a
// method `persistent` only for a persistent session AND a customer acceptance.
import { expect, test } from "@playwright/test";
import * as z from "zod/mini";

import { errorOf } from "../support/mock-api.js";
import {
  callSession,
  cardBody,
  createMockSession,
  encodeToken,
  expireMockSession,
  MOCK_PUBLISHABLE_KEY,
  SESSION_BASE,
  tokenFieldsOf,
} from "../support/tokenize.js";

const path = (id: string, route = ""): string => `${new URL(SESSION_BASE).pathname}/${id}${route}`;

const tokensSchema = z.object({
  associated_payment_methods: z.array(
    z.object({ payment_method_token: z.object({ data: z.string() }) }),
  ),
  storage_type: z.string(),
});
const tokensOf = (body: unknown): string[] =>
  tokensSchema
    .parse(body)
    .associated_payment_methods.map((entry) => entry.payment_method_token.data);

const ACCEPTANCE = {
  acceptance_type: "online",
  accepted_at: "2026-12-20T10:00:00.000Z",
  online: { user_agent: "e2e" },
};

test.describe("the session routes", () => {
  test("retrieve redacts the client secret and holds no token before a confirm", async ({
    request,
  }) => {
    const session = await createMockSession(request);
    const response = await callSession(request, { path: path(session.id), token: session.token });
    expect(response.status()).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ id: session.id, client_secret: "CLIENT_SECRET_REDACTED" });
    expect(tokensOf(body)).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(session.clientSecret);
  });

  test("a confirm REPLACES the session's tokens: two confirms leave the second one only", async ({
    request,
  }) => {
    const session = await createMockSession(request);
    const confirm = () =>
      callSession(request, {
        path: path(session.id, "/confirm"),
        token: session.token,
        body: cardBody(),
      });
    const first = tokensOf(await (await confirm()).json());
    const second = tokensOf(await (await confirm()).json());
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    const retrieved = await callSession(request, { path: path(session.id), token: session.token });
    expect(tokensOf(await retrieved.json())).toEqual(second);
  });

  test("a list call writes the customer's saved methods onto the session", async ({ request }) => {
    const session = await createMockSession(request, { customer_id: "cust_list" });
    await callSession(request, {
      path: path(session.id, "/confirm"),
      token: session.token,
      body: cardBody(),
    });
    const listed = await callSession(request, {
      path: path(session.id, "/list-payment-methods"),
      token: session.token,
    });
    expect(listed.status()).toBe(200);
    const retrieved = await callSession(request, { path: path(session.id), token: session.token });
    // The new token is gone from the session: only a retrieve before the list may tell a lost tokenize from none.
    expect(tokensOf(await retrieved.json())).toEqual(["token_mock_saved_marker"]);
  });

  test("two connectors give two card entries, which share only the country and the zip", async ({
    request,
  }) => {
    const session = await createMockSession(request, { mock_scenario: "billing" });
    const listed = await callSession(request, {
      path: path(session.id, "/list-payment-methods"),
      token: session.token,
    });
    const entries = z
      .object({
        payment_methods_enabled: z.array(
          z.object({
            payment_method_type: z.string(),
            payment_method_subtype: z.string(),
            required_fields: z.array(z.object({ required_field: z.string() })),
          }),
        ),
      })
      .parse(await listed.json()).payment_methods_enabled;
    expect(
      entries.map((entry) => [entry.payment_method_type, entry.payment_method_subtype]),
    ).toEqual([
      ["card", "credit"],
      ["card", "credit"],
    ]);
    const paths = entries.map((entry) =>
      entry.required_fields.map((field) => field.required_field),
    );
    const shared = paths[0]?.filter((one) => paths[1]?.includes(one)) ?? [];
    expect(shared).toEqual([
      "payment_method_data.card.card_number",
      "payment_method_data.billing.address.country",
      "payment_method_data.billing.address.zip",
    ]);
  });
});

test.describe("storage", () => {
  const cases = [
    { storage: "persistent", hasAcceptance: true, stored: "persistent" },
    { storage: "persistent", hasAcceptance: false, stored: "volatile" },
    { storage: "volatile", hasAcceptance: true, stored: "volatile" },
    { storage: "volatile", hasAcceptance: false, stored: "volatile" },
  ] as const;
  for (const { storage, hasAcceptance, stored } of cases) {
    test(`a ${storage} session ${hasAcceptance ? "with" : "without"} an acceptance stores ${stored}`, async ({
      request,
    }) => {
      const session = await createMockSession(request, { storage_type: storage });
      const response = await callSession(request, {
        path: path(session.id, "/confirm"),
        token: session.token,
        body: cardBody(hasAcceptance ? { customer_acceptance: ACCEPTANCE } : {}),
      });
      expect(response.status()).toBe(200);
      expect(tokensSchema.parse(await response.json()).storage_type).toBe(stored);
    });
  }

  test("an acceptance with a key the backend does not know is refused", async ({ request }) => {
    const session = await createMockSession(request);
    const response = await callSession(request, {
      path: path(session.id, "/confirm"),
      token: session.token,
      body: cardBody({ customer_acceptance: { ...ACCEPTANCE, consent: "yes" } }),
    });
    expect(response.status()).toBe(400);
  });
});

test.describe("scope and prefix", () => {
  test("only the configured prefix has the routes: another one is a bare 404", async ({
    request,
  }) => {
    const session = await createMockSession(request);
    for (const prefix of ["v1", "v3"]) {
      const response = await request.get(
        `${new URL(SESSION_BASE).origin}/${prefix}/payment-method-sessions/${session.id}`,
        { headers: { Authorization: session.token } },
      );
      expect(response.status(), prefix).toBe(404);
      expect(await response.text(), prefix).toBe("Not Found");
    }
  });

  test("every refusal of a credential is a 401 IR_01, in both directions", async ({ request }) => {
    const session = await createMockSession(request);
    const other = await createMockSession(request);
    const fields = tokenFieldsOf(session);
    const wrong: Record<string, string | undefined> = {
      "no header": undefined,
      "not a token": "not-base64!",
      "a payment's token": encodeToken({
        profile_id: fields["profile_id"] ?? "",
        publishable_key: MOCK_PUBLISHABLE_KEY,
        client_secret: "pay_x_secret_y",
        payment_id: "pay_x",
      }),
      "another session's token": other.token,
      "the wrong secret": encodeToken({ ...fields, client_secret: other.clientSecret }),
      "the wrong key": encodeToken({ ...fields, publishable_key: "pk_snd_other" }), // gitleaks:allow
      "the wrong profile": encodeToken({ ...fields, profile_id: "pro_other" }),
    };
    for (const [name, token] of Object.entries(wrong)) {
      for (const route of ["", "/list-payment-methods"]) {
        const response = await callSession(request, { path: path(session.id, route), token });
        expect(response.status(), `${name} ${route}`).toBe(401);
        expect((await errorOf(response)).code, name).toBe("IR_01");
      }
      const confirm = await callSession(request, {
        path: path(session.id, "/confirm"),
        token,
        body: cardBody(),
      });
      expect(confirm.status(), `${name} confirm`).toBe(401);
    }
    // The session's own token is refused on a payment's routes (the mock's fixed payment).
    const payment = await request.get(
      `${new URL(SESSION_BASE).origin}/payments/pay_mock_cards/client`,
      {
        headers: { "api-key": MOCK_PUBLISHABLE_KEY, Authorization: session.token },
        params: { client_secret: "pay_mock_cards_secret_MockSecret" },
      },
    );
    expect(payment.status()).toBe(401);
    expect((await errorOf(payment)).code).toBe("IR_01");
    // Without the session's token the same payment call works, so the refusal is the scope and nothing else.
    const plain = await request.get(
      `${new URL(SESSION_BASE).origin}/payments/pay_mock_cards/client`,
      {
        headers: { "api-key": MOCK_PUBLISHABLE_KEY },
        params: { client_secret: "pay_mock_cards_secret_MockSecret" },
      },
    );
    expect(plain.status()).toBe(200);
  });

  test("an expired session answers 404 IR_37 to every route", async ({ request }) => {
    const session = await createMockSession(request);
    await expireMockSession(request, session);
    for (const [route, body] of [
      ["", undefined],
      ["/list-payment-methods", undefined],
      ["/confirm", cardBody()],
    ] as const) {
      const response = await callSession(request, {
        path: path(session.id, route),
        token: session.token,
        body,
      });
      expect(response.status(), route).toBe(404);
      expect((await errorOf(response)).code, route).toBe("IR_37");
    }
  });
});

// Tokenizing a card in a v2 payment-method session on the playground (mock backend): the happy path, the merchant's consent and what
// it stores, what the merchant page can see, an expiring session, and a credential made for something else (doc 07 §5, ADR-066).
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { typeInto } from "../support/card.js";
import { watchHostSight } from "../support/watch.js";
import {
  acceptConsent,
  decodeToken,
  encodeToken,
  errorCodeOf,
  fillCard,
  fillSplitCard,
  expirePageSession,
  initSession,
  pmCardFrame,
  resultPanel,
  sdkAuthorizationOf,
  sessionEvents,
  sessionReady,
  sessionStatus,
  setSdkAuthorization,
  startTokenize,
  TEST_CARD,
  tokenize,
  tokenizedOf,
  tokenizeRequests,
} from "../support/tokenize.js";

/** The event log line of the session's `expire` event (a snapshot line also says "expired"). */
const EXPIRE_LINE = /^expire$/m;

test.describe("tokenize", () => {
  test("a card is tokenized: a token, the card's summary and the storage, with the token in the header only", async ({
    page,
  }) => {
    const requests = tokenizeRequests(page);
    await startTokenize(page, { storageType: "persistent" });
    await sessionReady(page);
    await fillCard(page);
    const method = tokenizedOf(await tokenize(page));
    expect(method.token).toMatch(/^token_/);
    expect(method.card).toMatchObject({ brand: "Visa", last4: "4242", expiryMonth: "12" });
    expect(method.card.expiryYear).toMatch(/^(20)?30$/);
    // The merchant gave no consent, so nothing was promised: the method is not kept.
    expect(method.storage).toBe("volatile");

    // The request carries the session's token in the Authorization header, and in no URL or body.
    const token = await sdkAuthorizationOf(page);
    expect(requests.authorizations()).toEqual([token]);
    expect(requests.urls()).toHaveLength(1);
    expect(requests.urls()[0]).not.toContain(token);
    const [body] = requests.bodies();
    expect(JSON.stringify(body)).not.toContain(token);
    expect(body).toMatchObject({ payment_method_type: "card" });
    expect(body).not.toHaveProperty("client_secret");
  });

  test("split fields tokenize too", async ({ page }) => {
    await startTokenize(page, { mode: "split" });
    await sessionReady(page);
    await fillSplitCard(page, "Test Customer");
    expect(tokenizedOf(await tokenize(page)).card.last4).toBe("4242");
  });

  test("a card that fails its own validation costs no request", async ({ page }) => {
    const requests = tokenizeRequests(page);
    await startTokenize(page);
    await sessionReady(page);
    await typeInto(pmCardFrame(page), "cardnumber", "4242");
    expect(errorCodeOf(await tokenize(page))).toBeTruthy();
    expect(requests.bodies()).toEqual([]);
  });

  test("a second tokenize of a tokenized session is refused", async ({ page }) => {
    const requests = tokenizeRequests(page);
    await startTokenize(page);
    await sessionReady(page);
    await fillCard(page);
    tokenizedOf(await tokenize(page));
    await page.locator("#pm-tokenize").click();
    await expect(resultPanel(page)).toContainText("session_completed");
    expect(requests.bodies()).toHaveLength(1);
  });
});

test.describe("consent", () => {
  test("no consent: no customer_acceptance is sent and the method is volatile", async ({
    page,
  }) => {
    const requests = tokenizeRequests(page);
    await startTokenize(page, { storageType: "persistent", customerId: "cust_consent" });
    await sessionReady(page);
    await fillCard(page);
    expect(tokenizedOf(await tokenize(page)).storage).toBe("volatile");
    expect(requests.bodies()[0]).not.toHaveProperty("customer_acceptance");
  });

  test("consent on a persistent session: an online acceptance without an IP address, and the method is persistent", async ({
    page,
  }) => {
    const requests = tokenizeRequests(page);
    await startTokenize(page, { storageType: "persistent", customerId: "cust_consent" });
    await sessionReady(page);
    await fillCard(page);
    await acceptConsent(page);
    expect(tokenizedOf(await tokenize(page)).storage).toBe("persistent");
    const [body] = requests.bodies();
    expect(body).toMatchObject({
      customer_acceptance: {
        acceptance_type: "online",
        online: { user_agent: expect.any(String) },
      },
    });
    expect(JSON.stringify(body)).not.toContain("ip_address");
  });

  test("consent on a volatile session: the session decides, the method is volatile", async ({
    page,
  }) => {
    await startTokenize(page, { storageType: "volatile" });
    await sessionReady(page);
    await fillCard(page);
    await acceptConsent(page);
    expect(tokenizedOf(await tokenize(page)).storage).toBe("volatile");
  });
});

test.describe("what the merchant page can see", () => {
  const holder = "Zqholder7421";
  // Values of the mock's answer that the SDK must not pass on: the holder name, the fingerprint and a saved method's token
  // (the session has a customer, so the list call put one on it).
  const withheld = [holder, "fp_mock_fingerprint_marker", "token_mock_saved_marker"];

  test("only the tokenize reply holds the token and the card summary", async ({ page }) => {
    const sight = await watchHostSight(page);
    const requests = tokenizeRequests(page);
    await startTokenize(page, {
      mode: "split",
      storageType: "persistent",
      customerId: "cust_leak",
    });
    await sessionReady(page);
    await fillSplitCard(page, holder);
    await acceptConsent(page);
    // A change event for the typed card has come back to the page, so the search below is not vacuous.
    await expect(sessionEvents(page)).toContainText('"empty":false');
    const method = tokenizedOf(await tokenize(page));

    // The card did reach the backend, from the SDK frame.
    expect(JSON.stringify(requests.bodies())).toContain(TEST_CARD.number);
    const seen = await sight();
    const everywhere = [
      ...seen.sent,
      ...seen.received,
      ...seen.urlTexts,
      ...seen.logs,
      ...seen.otherRequests,
      seen.pageText,
    ];
    for (const secret of [TEST_CARD.number, "4242 4242 4242 4242", ...withheld]) {
      expect(
        everywhere.filter((text) => text.includes(secret)),
        secret,
      ).toEqual([]);
    }
    // The one place the token may be is the reply: not a URL, a request, the console, or the session's own snapshots and events.
    for (const quiet of [...seen.urlTexts, ...seen.logs, ...seen.otherRequests]) {
      expect(quiet).not.toContain(method.token);
    }
    await expect(sessionEvents(page)).not.toContainText(method.token);
    await expect(sessionEvents(page)).not.toContainText(/4242|last4|token_/);
    expect(seen.pageText.split(method.token)).toHaveLength(2);
  });

  test("a failed tokenize shows an error code and nothing typed", async ({ page }) => {
    const sight = await watchHostSight(page);
    await startTokenize(page);
    await sessionReady(page);
    await fillCard(page);
    await expirePageSession(page);
    expect(errorCodeOf(await tokenize(page))).toBe("session_expired");
    const seen = await sight();
    expect([...seen.logs, ...seen.received, seen.pageText].join("\n")).not.toContain(
      TEST_CARD.number,
    );
  });
});

test.describe("expiry", () => {
  test("a session that reaches its expiry emits expire and refuses tokenize", async ({ page }) => {
    await startTokenize(page, { expiresIn: 3 });
    await sessionReady(page);
    await expect(sessionEvents(page)).toContainText(EXPIRE_LINE);
    await fillCard(page);
    expect(errorCodeOf(await tokenize(page))).toBe("session_expired");
  });

  test("a session the server ended is session_expired, and the session expires", async ({
    page,
  }) => {
    await startTokenize(page);
    await sessionReady(page);
    await fillCard(page);
    await expirePageSession(page);
    expect(errorCodeOf(await tokenize(page))).toBe("session_expired");
    await expect(sessionEvents(page)).toContainText(EXPIRE_LINE);
  });

  test("a session that ended before the start loads as expired, not as an integration error", async ({
    page,
  }) => {
    await startTokenize(page, { expiredBeforeInit: true });
    await expect(sessionStatus(page)).toContainText('"state": "expired"');
  });
});

test.describe("a credential made for something else", () => {
  const field = (page: Page) => sessionStatus(page);

  test("a payment's sdkAuthorization is refused before any request", async ({ page }) => {
    await startTokenize(page);
    const paymentToken = encodeToken({
      profile_id: "pro_mockPlayground0001",
      publishable_key: "pk_snd_0123456789abcdef0123456789abcdef", // gitleaks:allow
      client_secret: "pay_x_secret_y",
      payment_id: "pay_x",
    });
    await setSdkAuthorization(page, paymentToken);
    await initSession(page);
    await expect(field(page)).toContainText("IntegrationError invalid_credential");
  });

  test("a token whose secret is wrong is an integration error, not an expired session", async ({
    page,
  }) => {
    await startTokenize(page);
    const fields = decodeToken(await sdkAuthorizationOf(page));
    await setSdkAuthorization(page, encodeToken({ ...fields, client_secret: "cs_not_the_secret" }));
    await initSession(page);
    await expect(field(page)).toContainText("IntegrationError invalid_credential");
  });

  test("a token for another publishable key is refused", async ({ page }) => {
    await startTokenize(page);
    const fields = decodeToken(await sdkAuthorizationOf(page));
    await setSdkAuthorization(
      page,
      encodeToken({ ...fields, publishable_key: "pk_snd_other00000000000000000000000000" }), // gitleaks:allow
    );
    await initSession(page);
    await expect(field(page)).toContainText("IntegrationError credential_key_mismatch");
  });
});

// The Next.js example in production mode (the real CSP, no 'unsafe-eval') against the mock backend.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { fillCombinedCard } from "../support/card.js";
import {
  chooseLayout,
  EXAMPLE_EXPRESS_IFRAME,
  routeExampleWallets,
  walletsShown,
  countRequests,
  elementState,
  exampleAddress,
  examplePayment,
  fillExampleAddress,
  LAYOUT_WALK,
  watchHostConsoleErrors,
} from "../support/example-elements.js";
import {
  authorizeSheet,
  cancelSheet,
  clickGoogleButton,
  fakeCalls,
} from "../support/fake-google-pay.js";
import { at, choose } from "../support/payment-element.js";
import {
  confirmBodies,
  countListRequests,
  countSdkConfigRequests,
  watchHostSight,
  watchProblems,
} from "../support/watch.js";

const APP = "http://localhost:3000";
const SDK_ORIGIN = "http://localhost:9050";

const pay = (page: Page) => page.getByRole("button", { name: "Pay", exact: true });

test.beforeEach(async ({ page }) => {
  await routeExampleWallets(page);
});

test("the page response carries a nonce CSP, resource hints in the head and is not cached", async ({
  request,
}) => {
  const response = await request.get(`${APP}/`);
  const csp = response.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'/);
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toMatch(new RegExp(`(^|; )frame-src ${SDK_ORIGIN}(;|$)`));
  expect(csp).not.toContain("'unsafe-eval'");
  expect(response.headers()["cache-control"]).toContain("no-store");

  const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
  const html = await response.text();
  const head = html.split("</head>")[0] ?? "";
  expect(head).toContain(`<link rel="preconnect" href="${SDK_ORIGIN}" crossorigin="anonymous"/>`);
  expect(head).toMatch(
    new RegExp(
      `<link rel="preload" as="script" href="${SDK_ORIGIN}/v[^"]+/openpurchase\\.js" crossorigin="anonymous" nonce="${nonce}"/>`,
    ),
  );
  // The server rendered the placeholders that reserve the elements' space.
  expect(html).toMatch(/<div style="min-height:\d+px" data-op-element="address">/);
  expect(html).toMatch(/<div style="min-height:\d+px" data-op-element="payment">/);
});

test("checkout hydrates cleanly, loads the SDK and lists methods once, and pays a card", async ({
  page,
}) => {
  const listCount = countListRequests(page);
  const configCount = countSdkConfigRequests(page);
  const scriptCount = countRequests(page, "/openpurchase.js");
  const problems = await watchProblems(page);
  const hostErrors = watchHostConsoleErrors(page, APP);
  await page.goto(`${APP}/`);
  await walletsShown(page);
  await fillExampleAddress(page);
  await fillCombinedCard(examplePayment(page));
  await expect(elementState(page)).toHaveText("address: complete, payment: complete (card)");
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
  await expect(page.getByTestId("session-state")).toContainText(
    "Session state: completed, payment status: succeeded",
  );

  expect(listCount()).toBe(1);
  expect(configCount()).toBe(1);
  // The preload is used by the script `loadOpenPurchase` inserts: one request, not two.
  expect(scriptCount()).toBe(1);
  expect(hostErrors).toEqual([]);
  expect(problems.pageErrors).toEqual([]);
  expect(await problems.cspViolations()).toEqual([]);
});

test("a layout switch replaces the payment frame only and pays in the list layout", async ({
  page,
}) => {
  const hostErrors = watchHostConsoleErrors(page, APP);
  await page.goto(`${APP}/`);
  await walletsShown(page);
  const payment = page.locator('[data-op-element="payment"] iframe[src*="/payment.html"]');
  const address = page.locator('[data-op-element="address"] iframe');
  await expect(examplePayment(page).getByRole("tab", { name: "Card" })).toBeVisible();
  // A marker survives only on an element that is not replaced.
  await address.evaluate((element) => {
    element.setAttribute("data-kept", "1");
  });
  for (const layout of LAYOUT_WALK.slice(0, 2)) {
    await payment.evaluate((element) => {
      element.setAttribute("data-kept", "1");
    });
    await chooseLayout(page, layout);
    await expect(payment).toHaveCount(1);
    await expect(payment).not.toHaveAttribute("data-kept", "1");
  }
  await expect(address).toHaveAttribute("data-kept", "1");

  await chooseLayout(page, "list");
  await fillExampleAddress(page);
  await choose(examplePayment(page), "list", "Card");
  await fillCombinedCard(examplePayment(page));
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
  expect(hostErrors).toEqual([]);
});

test("three-ds redirects to /return, which shows succeeded and hides the secret", async ({
  page,
}) => {
  const returnResponses: Record<string, string>[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === APP && url.pathname === "/return") returnResponses.push(response.headers());
  });
  await page.goto(`${APP}/?scenario=three-ds`);
  // This scenario's connector asks for the two names only.
  await fillAddress(exampleAddress(page), {
    "billing.address.first_name": "Ada",
    "billing.address.last_name": "Lovelace",
  });
  await fillCombinedCard(examplePayment(page));
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page).toHaveURL(new RegExp(`^${APP}/return`));
  await expect(page.getByRole("status")).toContainText("Status: succeeded");
  // The page removes the query in an effect, so wait for it before reading the URL.
  await expect.poll(() => new URL(page.url()).search).toBe("");
  expect(page.url()).not.toContain("secret");

  expect(returnResponses.length).toBeGreaterThan(0);
  for (const headers of returnResponses) {
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["cache-control"]).toContain("no-store");
  }
});

test("values typed in the elements never reach the merchant page", async ({ page }) => {
  const sight = await watchHostSight(page);
  await page.goto(`${APP}/`);
  const typed = ["Zqfirst7421", "Zqcity7421", "zq7421@example.com", "9187421742"];
  await exampleAddress(page)
    .locator('[name="billing.address.first_name"]')
    .fill(typed[0] ?? "");
  await exampleAddress(page)
    .locator('[name="billing.address.city"]')
    .fill(typed[1] ?? "");
  await exampleAddress(page)
    .locator('[name="email"]')
    .fill(typed[2] ?? "");
  // KNET asks the payment element for the phone; the address element owns the rest.
  await choose(examplePayment(page), "tabs", "KNET");
  await examplePayment(page)
    .locator('[name="billing.phone.number"]')
    .fill(typed[3] ?? "");
  // The frames' change events came back, so the search is not vacuous.
  await expect(elementState(page)).toContainText("(knet)");
  const seen = await sight();
  expect(seen.received.filter((text) => text.includes("changed")).length).toBeGreaterThan(0);
  const everywhere = [
    ...seen.sent,
    ...seen.received,
    ...seen.urlTexts,
    ...seen.logs,
    ...seen.otherRequests,
    seen.pageText,
  ];
  for (const secret of typed) {
    expect(
      everywhere.filter((text) => text.includes(secret)),
      secret,
    ).toEqual([]);
  }
});

test("the express element shows Google Pay and the payment element's strip is there", async ({
  page,
}) => {
  const hostErrors = watchHostConsoleErrors(page, APP);
  await page.goto(`${APP}/`);
  await walletsShown(page);
  expect(hostErrors).toEqual([]);
});

test("a wallet click keeps Pay off until the sheet is cancelled", async ({ page }) => {
  await page.goto(`${APP}/`);
  await walletsShown(page);
  await fillExampleAddress(page);
  await fillCombinedCard(examplePayment(page));
  await expect(pay(page)).toBeEnabled();
  await clickGoogleButton(page, EXAMPLE_EXPRESS_IFRAME);
  await expect(pay(page)).toBeDisabled();
  await expect.poll(async () => (await fakeCalls(page, EXAMPLE_EXPRESS_IFRAME)).length).toBe(1);
  await cancelSheet(page, EXAMPLE_EXPRESS_IFRAME);
  await expect(pay(page)).toBeEnabled();
});

test("a wallet payment ends the session; the card form is not involved", async ({ page }) => {
  const confirms = confirmBodies(page);
  await page.goto(`${APP}/`);
  await clickGoogleButton(page, EXAMPLE_EXPRESS_IFRAME);
  await expect.poll(async () => (await fakeCalls(page, EXAMPLE_EXPRESS_IFRAME)).length).toBe(1);
  expect(await authorizeSheet(page, EXAMPLE_EXPRESS_IFRAME)).toEqual({
    transactionState: "SUCCESS",
  });
  await expect(page.getByTestId("session-state")).toContainText(
    "Session state: completed, payment status: succeeded",
  );
  expect(confirms.count()).toBe(1);
  expect(at(confirms.bodies()[0], "payment_method_type")).toBe("google_pay");
});

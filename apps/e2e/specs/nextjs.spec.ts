// The Next.js example in production mode (the real CSP, no 'unsafe-eval') against the mock backend.
import { expect, test, type Page } from "@playwright/test";

import { fillBilling } from "../support/billing.js";
import { fillCombinedCard } from "../support/card.js";
import { countListRequests, countSdkConfigRequests, watchProblems } from "../support/watch.js";

const APP = "http://localhost:3000";
const SDK_ORIGIN = "http://localhost:9050";

const cardFrame = (page: Page) => page.frameLocator('iframe[title="Card payment details"]');

test("the page response carries a nonce CSP and is not cached", async ({ request }) => {
  const response = await request.get(`${APP}/`);
  const csp = response.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'/);
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toMatch(new RegExp(`(^|; )frame-src ${SDK_ORIGIN}(;|$)`));
  expect(csp).not.toContain("'unsafe-eval'");
  expect(response.headers()["cache-control"]).toContain("no-store");
});

test("checkout loads cleanly, lists payment methods once and pays", async ({ page }) => {
  const listCount = countListRequests(page);
  const configCount = countSdkConfigRequests(page);
  const problems = await watchProblems(page);
  await page.goto(`${APP}/`);
  const payButton = page.getByRole("button", { name: "Pay" });
  await expect(payButton).toBeEnabled();
  await fillCombinedCard(cardFrame(page));
  await fillBilling(page);
  await payButton.click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
  await expect(page.getByTestId("session-state")).toContainText(
    "Session state: completed, payment status: succeeded",
  );

  expect(listCount()).toBe(1);
  expect(configCount()).toBe(1);
  expect(problems.consoleErrors).toEqual([]);
  expect(problems.pageErrors).toEqual([]);
  expect(await problems.cspViolations()).toEqual([]);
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
  await expect(page.getByRole("button", { name: "Pay" })).toBeEnabled();
  await fillCombinedCard(cardFrame(page));
  await fillBilling(page);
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

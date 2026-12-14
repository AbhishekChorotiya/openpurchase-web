// What the merchant page can see while the payment element holds card and personal data: nothing typed in it. The
// sentinels are typed only into the SDK frame; the page's messages, frame URLs, console, change events and requests are
// searched for them, and a value typed in one method's form must not ride along with another method.
import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import { at, choose, fillMethod, payAndReturn, startPayment } from "../support/payment-element.js";
import { paymentFrame } from "../support/playground.js";
import { confirmBodies, watchHostSight } from "../support/watch.js";

const TYPED = {
  "billing.address.first_name": "Zqfirst7421",
  "billing.address.last_name": "Zqlast7421",
  email: "zq7421@example.com",
  "billing.address.line1": "Zqline1 7421",
  "billing.address.line2": "Zqline2 7421",
  "billing.address.city": "Zqcity7421",
  "billing.address.zip": "Zq7421",
};
const CARD = "4242424242424242";

test("typed values never reach the merchant page", async ({ page }) => {
  const sight = await watchHostSight(page);
  await startPayment(page, "tabs");
  const frame = paymentFrame(page);
  await fillMethod(frame);
  for (const [id, text] of Object.entries(TYPED)) {
    const field = frame.locator(`[name="${id}"]`);
    await field.fill("");
    await field.fill(text);
  }
  await fillCombinedCard(frame);
  // A change event for the typed input has come back to the page, so the search is not vacuous.
  await expect(page.locator("#payment-events")).toContainText('"empty": false');
  await choose(frame, "tabs", "Klarna");

  const seen = await sight();
  expect(seen.received.filter((text) => text.includes("payment.changed")).length).toBeGreaterThan(
    0,
  );
  const everywhere = [
    ...seen.sent,
    ...seen.received,
    ...seen.urlTexts,
    ...seen.logs,
    ...seen.otherRequests,
    seen.pageText,
  ];
  for (const secret of [...Object.values(TYPED), CARD, "4242 4242 4242 4242"]) {
    expect(
      everywhere.filter((text) => text.includes(secret)),
      secret,
    ).toEqual([]);
  }
  // The merchant's own sight of the element is its events, which hold no value, brand or last four.
  await expect(page.locator("#payment-events")).not.toContainText(/4242|brand|last4/);
});

test("a value typed in another method's form is not sent", async ({ page }) => {
  const confirms = confirmBodies(page);
  await startPayment(page, "tabs");
  const frame = paymentFrame(page);
  // The card form takes a name, a line and the card; the customer then switches to Przelewy24, which asks for the email only.
  await frame.locator('[name="billing.address.line1"]').fill("Zqother 7421");
  await frame.locator('[name="billing.address.first_name"]').fill("Zqfirst7421");
  await fillCombinedCard(frame);
  await choose(frame, "tabs", "Przelewy24");
  await payAndReturn(page);
  await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
  const body = JSON.stringify(confirms.bodies());
  expect(body).not.toContain("Zqother 7421");
  expect(body).not.toContain("Zqfirst7421");
  expect(body).not.toContain(CARD);
  const [first] = confirms.bodies();
  expect(at(first, "payment_method_data.card")).toBeUndefined();
  expect(at(first, "payment_method_type")).toBe("przelewy24");
});

// The list changes under an open element: the merchant disables the selected method, the session refreshes, and the
// element moves its selection. The waits are on the session's `paymentmethodschange` event, shown in the events log.
import { expect, test } from "../support/csp-guard.js";

import { unlistMockMethods } from "../support/mock-api.js";
import {
  choose,
  methodsChanges,
  payAndReturn,
  startPayment,
  watchPaymentId,
} from "../support/payment-element.js";
import { paymentFrame } from "../support/playground.js";
import { confirmBodies } from "../support/watch.js";

test("a method removed while selected is dropped on refresh and a new pick pays", async ({
  page,
  request,
}) => {
  const confirms = confirmBodies(page);
  const paymentId = watchPaymentId(page);
  await startPayment(page, "tabs");
  const frame = paymentFrame(page);
  await choose(frame, "tabs", "iDEAL");
  await expect(page.locator("#payment-events")).toContainText('"type": "ideal"');

  const changesBefore = await methodsChanges(page);
  await unlistMockMethods(request, paymentId(), ["ideal"]);
  await page.locator("#refresh").click();
  await expect.poll(() => methodsChanges(page)).toBeGreaterThan(changesBefore);

  await expect(frame.getByRole("tab", { name: "iDEAL" })).toHaveCount(0);
  // The selection moved off the vanished method, and the element says so.
  await expect(page.locator("#payment-events")).not.toContainText('"type": "ideal"');
  await expect(page.locator("#payment-events")).toContainText('"selected"');
  await expect(frame.getByRole("tab", { selected: true })).toHaveCount(1);

  await choose(frame, "tabs", "PayPal");
  await payAndReturn(page);
  await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
  const [body] = confirms.bodies();
  expect(JSON.stringify(body)).toContain('"payment_method_type":"paypal"');
  expect(JSON.stringify(body)).not.toContain("ideal");
});

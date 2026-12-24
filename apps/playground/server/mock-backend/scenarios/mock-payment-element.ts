// What the mock serves for the payment element scenarios: E1 and E2 as one consistent pair (derive-payment-element.ts),
// and the redirect a non-card confirm answers with.
import { deriveEligibility, deriveListing } from "./derive-payment-element.ts";
import { paymentElementScenarios } from "./payment-element-scenarios.ts";
import { fixtureOfScenario, scenarioOf } from "../mock-store.ts";
import type { Payment, Recorded } from "../mock-store.ts";

// The recorded pair the payment element scenarios are derived from.
const BASE = "eur";

export const isPaymentElementPayment = (payment: Payment): boolean =>
  paymentElementScenarios.has(payment.scenario);

/** E1 of the payment, or undefined when its scenario is not a payment element one (the recorded list applies). */
export function paymentElementListing(payment: Payment): Recorded | undefined {
  if (!isPaymentElementPayment(payment)) return undefined;
  const own = scenarioOf(fixtureOfScenario(payment.scenario)).paymentMethods;
  return deriveListing(scenarioOf(BASE).paymentMethods, own, payment.unlisted);
}

/** E2 of the payment, or undefined when its scenario is not a payment element one. */
export function paymentElementEligibility(payment: Payment): Recorded | undefined {
  const scenario = paymentElementScenarios.get(payment.scenario);
  if (scenario === undefined) return undefined;
  return deriveEligibility(scenarioOf(BASE).sdkConfig, scenario.isAfterpayEligible);
}

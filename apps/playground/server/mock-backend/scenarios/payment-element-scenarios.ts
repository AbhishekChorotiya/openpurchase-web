// The mock's payment element scenarios (doc 24 §10): each serves one consistent pair, the E1 list and the E2 eligibility
// together, so every method it lists is exercised end to end through the pair rule. Data only, so the store can read it.
// The pair is the recorded `eur` one (E1 `eur`, E2 `sdk-config-2.json`, whose contexts cover the nine methods) plus the
// one method the recording lacks, afterpay_clearpay, cloned from the recorded klarna entry (derive-payment-element.ts).

export interface PaymentElementScenario {
  /** The recorded payment this scenario reuses (its intent, session tokens and saved cards). */
  readonly fixture: "eur" | "customer";
  /** Whether E2 makes afterpay_clearpay eligible; when false E1 lists it and E2 does not (the empty-form case). */
  readonly isAfterpayEligible: boolean;
  /** Method types E1 does not list from the start (the unlist call replaces them). */
  readonly unlisted?: readonly string[];
}

export const paymentElementScenarios: ReadonlyMap<string, PaymentElementScenario> = new Map([
  // Guest, all nine methods listed and eligible.
  ["payment-element", { fixture: "eur", isAfterpayEligible: true }],
  // The playground customer's saved cards next to the nine methods.
  ["payment-element-saved", { fixture: "customer", isAfterpayEligible: true }],
  // A card-only merchant: no wallet is listed, so the payment element has no wallet strip.
  [
    "payment-element-cards-only",
    { fixture: "eur", isAfterpayEligible: true, unlisted: ["google_pay", "apple_pay", "paypal"] },
  ],
  // E1 lists afterpay_clearpay, E2 has no eligibility for it: shown, with an empty form.
  ["payment-element-unlisted", { fixture: "eur", isAfterpayEligible: false }],
]);

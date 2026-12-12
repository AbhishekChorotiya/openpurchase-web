// The mock's billing-required scenarios (doc 24 §10): which recorded payment each reuses, the connectors its derived E2
// offers for cards, and the write paths the confirm oracle (mock-billing.ts) requires. Data only, so the store can read it.
// The required lists are written out by hand from the evaluation of the recorded E2 config (see
// generate-mock-lists.ts), not taken from the SDK's form engine, so a bug in the engine cannot hide here.
const BILLING = "payment_method_data.billing";
const ADDRESS = `${BILLING}.address`;

export interface BillingScenario {
  /** The recorded payment this scenario reuses (its E1, saved cards, intent). */
  readonly fixture: "cards" | "customer";
  /** Connectors the derived E2 offers for cards. */
  readonly connectors: readonly string[];
  /** Write paths a confirm must carry, in the order the oracle reports the first missing one. `state` is added per country. */
  readonly required: readonly string[];
  /** Whether the connector set makes the state required in the countries of STATE_REQUIRED_COUNTRIES. */
  readonly isStateCountryDependent: boolean;
  /** Paths the recorded intent already carries: the backend completes the confirm from them. */
  readonly intentProvides: readonly string[];
}

// Evaluated from sdk-config-1.json for Card, Credit, non_mandate in the US (the oracle adds the state per country).
const US_ADDRESS = [
  `${ADDRESS}.first_name`,
  `${ADDRESS}.last_name`,
  `${ADDRESS}.line1`,
  `${ADDRESS}.city`,
  `${ADDRESS}.country`,
  `${ADDRESS}.zip`,
];
// The recorded customer fixture carries customer@example.com on the intent (billing.email and email).
const CUSTOMER_INTENT = [`${BILLING}.email`, "email"];

export const billingScenarios: ReadonlyMap<string, BillingScenario> = new Map([
  [
    "billing-required",
    {
      fixture: "cards",
      connectors: ["cybersource"],
      required: [...US_ADDRESS, `${BILLING}.email`],
      isStateCountryDependent: true,
      intentProvides: [],
    },
  ],
  [
    "billing-required-customer",
    {
      fixture: "customer",
      connectors: ["cybersource"],
      required: [...US_ADDRESS, `${BILLING}.email`],
      isStateCountryDependent: true,
      intentProvides: CUSTOMER_INTENT,
    },
  ],
  [
    "billing-required-root-email",
    {
      fixture: "cards",
      connectors: ["bankofamerica"],
      required: [...US_ADDRESS, "email"],
      isStateCountryDependent: true,
      intentProvides: [],
    },
  ],
  [
    "billing-required-multi",
    {
      fixture: "cards",
      // The union of the three: stripe adds nothing beyond the names, bambora only billing.email.
      connectors: ["stripe", "cybersource", "bambora"],
      required: [...US_ADDRESS, `${BILLING}.email`],
      isStateCountryDependent: true,
      intentProvides: [],
    },
  ],
  [
    "billing-required-saved",
    {
      fixture: "customer",
      connectors: ["cybersource"],
      required: [...US_ADDRESS, `${BILLING}.email`],
      isStateCountryDependent: true,
      intentProvides: CUSTOMER_INTENT,
    },
  ],
]);

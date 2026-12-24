// The mock's wallet scenarios (doc 12 §5): each reuses the recorded `cards` payment and only changes what the charge total
// is and what the Google Pay session token asks the sheet to collect. Data only, so the store can read it.
export interface WalletScenario {
  /** The recorded payment this scenario reuses. */
  readonly fixture: "cards";
  /** Minor units the merchant set as shipping at creation; E5 reports it and the charge total includes it. */
  readonly shippingCost?: number;
  /** Minor units of surcharge E5 reports; the SDK fails closed on it. */
  readonly surchargeAmount?: number;
  /** Minor units of order tax E5 reports (`order_tax_amount`, in `net_amount`); PayPal's order omits it, so the SDK makes PayPal unavailable. */
  readonly taxAmount?: number;
  /** The server flag `shipping_address_required` of the Google Pay entry (E3). */
  readonly isShippingRequired: boolean;
  /** The backend's Apple call fails after the first E3 (a click's merchant validation): E3 answers `no_session_token_received`. */
  readonly isAppleRefetchFailing?: boolean;
}

export const walletScenarios: ReadonlyMap<string, WalletScenario> = new Map([
  // Fixed shipping: the sheet shows amount + shipping and collects the shipping address.
  ["wallet-shipping", { fixture: "cards", shippingCost: 500, isShippingRequired: true }],
  // A surcharge the wallet sheet cannot show: Google Pay is unavailable.
  ["wallet-surcharge", { fixture: "cards", surchargeAmount: 150, isShippingRequired: false }],
  // Order tax: the backend's PayPal order carries none, so the SDK fails closed and PayPal is unavailable.
  ["wallet-tax", { fixture: "cards", taxAmount: 500, isShippingRequired: false }],
  // The Apple Pay entry shows at mount, but the merchant validation at the click fails (the domain is not verified).
  [
    "wallet-apple-validation-fails",
    { fixture: "cards", isShippingRequired: false, isAppleRefetchFailing: true },
  ],
]);

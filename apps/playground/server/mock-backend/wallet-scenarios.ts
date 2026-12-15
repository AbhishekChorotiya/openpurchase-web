// The mock's wallet scenarios (doc 12 §5): each reuses the recorded `cards` payment and only changes what the charge total
// is and what the Google Pay session token asks the sheet to collect. Data only, so the store can read it.
export interface WalletScenario {
  /** The recorded payment this scenario reuses. */
  readonly fixture: "cards";
  /** Minor units the merchant set as shipping at creation; E5 reports it and the charge total includes it. */
  readonly shippingCost?: number;
  /** Minor units of surcharge E5 reports; the SDK fails closed on it. */
  readonly surchargeAmount?: number;
  /** The server flag `shipping_address_required` of the Google Pay entry (E3). */
  readonly isShippingRequired: boolean;
}

export const walletScenarios: ReadonlyMap<string, WalletScenario> = new Map([
  // Fixed shipping: the sheet shows amount + shipping and collects the shipping address.
  ["wallet-shipping", { fixture: "cards", shippingCost: 500, isShippingRequired: true }],
  // A surcharge the wallet sheet cannot show: Google Pay is unavailable.
  ["wallet-surcharge", { fixture: "cards", surchargeAmount: 150, isShippingRequired: false }],
]);

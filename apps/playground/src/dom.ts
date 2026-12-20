// The playground page's elements and small helpers for reading and writing them.
export const elements = {
  createForm: document.querySelector<HTMLFormElement>("#create-form"),
  sessionForm: document.querySelector<HTMLFormElement>("#session-form"),
  output: document.querySelector<HTMLPreElement>("#output"),
  destroyButton: document.querySelector<HTMLButtonElement>("#destroy"),
  paySection: document.querySelector<HTMLElement>("#pay-section"),
  payButton: document.querySelector<HTMLButtonElement>("#pay"),
  cardEvents: document.querySelector<HTMLPreElement>("#card-events"),
  confirmResult: document.querySelector<HTMLPreElement>("#confirm-result"),
  sandboxNote: document.querySelector<HTMLSpanElement>("#sandbox-note"),
  returnStatus: document.querySelector<HTMLPreElement>("#return-status"),
  scenarioRow: document.querySelector<HTMLParagraphElement>("#scenario-row"),
  modeSelect: document.querySelector<HTMLSelectElement>("#mode"),
  newCardBlock: document.querySelector<HTMLElement>("#new-card-block"),
  splitBlock: document.querySelector<HTMLElement>("#split-block"),
  combinedBlock: document.querySelector<HTMLElement>("#combined-block"),
  paymentBlock: document.querySelector<HTMLElement>("#payment-block"),
  paymentOptions: document.querySelector<HTMLInputElement>("#payment-options"),
  paymentConfirm: document.querySelector<HTMLSelectElement>("#payment-confirm"),
  paymentEvents: document.querySelector<HTMLPreElement>("#payment-events"),
  paymentWalletEvents: document.querySelector<HTMLPreElement>("#payment-wallet-events"),
  paymentWalletConfirm: document.querySelector<HTMLButtonElement>("#payment-wallet-confirm"),
  paymentWalletConfirmResult: document.querySelector<HTMLPreElement>(
    "#payment-wallet-confirm-result",
  ),
  payPayment: document.querySelector<HTMLButtonElement>("#pay-payment"),
  paymentCollapse: document.querySelector<HTMLButtonElement>("#payment-collapse"),
  expressToggle: document.querySelector<HTMLInputElement>("#express-toggle"),
  expressSection: document.querySelector<HTMLElement>("#express-section"),
  expressEvents: document.querySelector<HTMLPreElement>("#express-events"),
  expressOptions: document.querySelector<HTMLInputElement>("#express-options"),
  expressConfirm: document.querySelector<HTMLButtonElement>("#express-confirm"),
  expressConfirmResult: document.querySelector<HTMLPreElement>("#express-confirm-result"),
  savedBlock: document.querySelector<HTMLElement>("#saved-block"),
  savedList: document.querySelector<HTMLElement>("#saved-list"),
  savedCvcMount: document.querySelector<HTMLElement>("#saved-cvc"),
  paySaved: document.querySelector<HTMLButtonElement>("#pay-saved"),
  serverConfirm: document.querySelector<HTMLInputElement>("#server-confirm"),
  nextActionButton: document.querySelector<HTMLButtonElement>("#next-action"),
  refreshButton: document.querySelector<HTMLButtonElement>("#refresh"),
  seedButton: document.querySelector<HTMLButtonElement>("#seed"),
  seedStatus: document.querySelector<HTMLElement>("#seed-status"),
  appearanceForm: document.querySelector<HTMLFormElement>("#appearance-form"),
  appearanceStatus: document.querySelector<HTMLPreElement>("#appearance-status"),
  sessionState: document.querySelector<HTMLOutputElement>("#session-state"),
  sessionEvents: document.querySelector<HTMLPreElement>("#session-events"),
  elementTarget: document.querySelector<HTMLSelectElement>("#element-target"),
  elementPatch: document.querySelector<HTMLInputElement>("#element-patch"),
  elementStatus: document.querySelector<HTMLPreElement>("#element-status"),
  elementUpdate: document.querySelector<HTMLButtonElement>("#element-update"),
  elementFocus: document.querySelector<HTMLButtonElement>("#element-focus"),
  elementBlur: document.querySelector<HTMLButtonElement>("#element-blur"),
  elementClear: document.querySelector<HTMLButtonElement>("#element-clear"),
  billingFields: document.querySelector<HTMLElement>("#billing-fields"),
  billingDemo: document.querySelector<HTMLInputElement>("#billing-demo"),
  billingValidate: document.querySelector<HTMLButtonElement>("#billing-validate"),
  billingRequests: document.querySelector<HTMLOutputElement>("#billing-requests"),
  billingErrors: document.querySelector<HTMLPreElement>("#billing-errors"),
  billingSchema: document.querySelector<HTMLPreElement>("#billing-schema"),
  billingUi: document.querySelector<HTMLSelectElement>("#billing-ui"),
  billingSection: document.querySelector<HTMLElement>("#billing-section"),
  addressDefaults: document.querySelector<HTMLInputElement>("#address-defaults"),
  addressSection: document.querySelector<HTMLElement>("#address-section"),
  addressEvents: document.querySelector<HTMLPreElement>("#address-events"),
  pmForm: document.querySelector<HTMLFormElement>("#pm-form"),
  pmStatus: document.querySelector<HTMLPreElement>("#pm-status"),
  pmCreate: document.querySelector<HTMLButtonElement>("#pm-create"),
  pmDestroy: document.querySelector<HTMLButtonElement>("#pm-destroy"),
  pmSection: document.querySelector<HTMLElement>("#pm-section"),
  pmSplit: document.querySelector<HTMLElement>("#pm-split"),
  pmCombined: document.querySelector<HTMLElement>("#pm-combined"),
  pmConsent: document.querySelector<HTMLInputElement>("#pm-consent"),
  pmTokenize: document.querySelector<HTMLButtonElement>("#pm-tokenize"),
  pmRefresh: document.querySelector<HTMLButtonElement>("#pm-refresh"),
  pmEvents: document.querySelector<HTMLPreElement>("#pm-events"),
  pmResult: document.querySelector<HTMLPreElement>("#pm-result"),
  partsSampleButton: document.querySelector<HTMLButtonElement>("#parts-sample"),
};

export const show = (value: unknown): void => {
  const { output } = elements;
  if (output)
    output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
};

export const showIn = (target: HTMLPreElement | null, text: unknown): void => {
  if (target) target.textContent = JSON.stringify(text, null, 2);
};

export const input = (form: HTMLFormElement | null, name: string) =>
  form?.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${name}]`);

export const value = (form: HTMLFormElement | null, name: string): string =>
  input(form, name)?.value.trim() ?? "";

export const setValue = (form: HTMLFormElement | null, name: string, next: string): void => {
  const field = input(form, name);
  if (field) field.value = next;
};

# 13 · Card Fields, Validation and Tokenization

## 1. Element types

| Type | Iframes | Use |
|---|---|---|
| `payment` | 1 (card form inside) | Full checkout |
| `card` | 1 (number, expiry, CVC in one row) | Compact card-only |
| `cardNumber`, `cardExpiry`, `cardCvc`, `cardholderName` | 1 each | Custom layouts, headless |
| `cardCvc` with `{ brand }` | 1 | Saved-card CVC |

All types share the same field components and core validation. Only the layout differs.

Every type above is a `SecureInputProvider` source ([25 §4.1](./25-headless-architecture.md#41-secureinputprovider-card-data)).

### Card inputs inside the payment element (M2 step 4)

The payment element's frame (`payment.html`, [05](./05-iframe-communication.md), ADR-045) renders the same card input components as the card element (`shared/card-inputs`) for its `card` panel: number, expiry and CVC, with the same core validation (a cardholder name input, shown when the config asks for it, is planned and not built). The values stay in the frame's secure inputs, outside the form model of the method forms (ADR-058), and leave only on `secure_input.collect` over the controller sibling link as `Sensitive`; the page never receives them, and `change` has no brand or last four digits. For a **saved card** the selected row shows the secure CVC input (`cardCvc` fixed to the saved row's brand) next to the radio, as a sibling control, with the accessible name "Security code for {brand} ending {last4}", only when `requiresCvc` is true; selecting another row clears it, and an empty or invalid CVC returns the existing `cvc_required`, `cvc_incomplete` or `cvc_invalid`. `confirm({ paymentMethod: { type: 'card' } })` with a payment element mounted is answered by the element's card panel.

## 2. Card brands (core)

Detection and Luhn come from Braintree's maintained **credit-card-type** and **card-validator** libraries ([26 §11](./26-tech-stack.md#11-smaller-choices)). Networks they lack (RuPay, Cartes Bancaires, eftpos AU, Elo, Mir, …) are registered with `addCard`. `core/domain/card/brands.ts` wraps them and adds what only we need: the backend network name and co-badge handling.

```ts
interface CardBrandSpec {
  brand: CardBrand;                                // 'visa' | 'mastercard' | 'amex' | 'discover' | 'diners' | 'jcb' | 'unionpay' | 'maestro' | 'rupay' | 'cartes_bancaires' | 'interac' | 'elo' | 'mir' | 'eftpos_au' | …
  wireNetwork?: string;                            // backend PascalCase: 'Visa', 'AmericanExpress', …; absent for brands the backend has no network for (Elo, Mir, and brands only known through co-badging)
  libraryType: string;                             // credit-card-type id ('visa', 'american-express', or our addCard id)
  panLengths: readonly number[];                   // from the library's `lengths`
  cvcLength: number;                               // from `code.size`
  gaps: readonly number[];                         // display grouping, from `gaps`
  luhn: boolean;
}
```

- **Detection** (`detectBrand(pan): readonly BrandMatch[]`, in `detect-brand.ts`) calls `creditCardType(prefix)`, which returns every possible match ordered by pattern strength. One match → `certain`; several → `possible`. Each match is `{ brand, certainty: 'possible' | 'certain' }`; an empty or unknown prefix gives `[]`. Cartes Bancaires, Interac and eftpos AU are registered without prefixes (co-badged with Visa or Mastercard), so only the backend lookup can name them. The icon may show a *possible* brand; validation uses only a *certain* one.
- **Co-badged cards (P1):** the eligible networks are `GET /cards/{bin}` → `co_badged_card_networks`, intersected with the `card_networks` enabled in the list. The customer picks one (EU IFR Art. 8 requires that choice), and it is sent as `card_network`.
- There are no test-card exceptions. Every PAN must pass Luhn when its brand requires it.

## 3. Validation and formatting (core, pure)

Implemented in `core/packages/core/src/domain/card/` and exported through `@openpurchase/core/domain`: `brands.ts` (`CARD_BRAND_SPECS`, `getCardBrandSpec`), `detect-brand.ts`, `card-number.ts` (`validateCardNumber`, `passesLuhn`), `card-expiry.ts`, `card-cvc.ts`, `mask-card-number.ts`, `mask-expiry.ts` (shared helpers in `input-mask.ts`) and `card-details.ts`. `validateExpiry` takes `now` as epoch milliseconds, like `ClockPort.now()`. `card-validator` is used only for the CVC length check: Luhn and expiry are our own, because the library's cannot cover the custom brands and it reads the clock itself. `validateCardholderName(name)` is built (`cardholder-name.ts`): empty gives `field_required`; over 100 characters or digits only gives `field_invalid`. Also built: `brandFromNetworkName` (reverse brand lookup for saved methods) and `isExpiryPast`. Not built yet: co-badged card lookup.

| Function | Rules → error codes |
|---|---|
| `validateCardNumber(pan, { allowedBrands })` | digits; length in `panLengths`; Luhn; brand allowed → `card_number_incomplete`, `card_number_invalid`, `card_brand_unsupported` |
| `validateExpiry(month, year, now)` | 1–12; valid through the end of the month; ≤ 50 years ahead → `expiry_incomplete`, `expiry_invalid`, `expiry_in_past` |
| `validateCvc(cvc, brand?)` | length by brand (unknown brand: 3–4) → `cvc_incomplete`, `cvc_invalid` |
| `validateCardholderName(name)` | 1–100 characters, trimmed, not digits only → `field_invalid` (`field: 'cardholderName'`) |
| `maskCardNumber(input, caret, brand)` → `{ value, caret }` | grouping from `gaps`, **caret preserved** |
| `maskExpiry(input, caret)` | `MM / YY`, auto-prefixes `0` for months 2–9, deletes across the separator |

**Input handling:**
- Paste is cleaned of spaces and dashes.
- `autocomplete` tokens: `cc-number`, `cc-exp`, `cc-csc`, `cc-name`. Browsers autofill across same-origin iframes of the same form, and our split fields share an origin.
- **Auto-advance:** when a field is complete, the engine tells the next element (in mount order) to focus. Configurable per field.

## 4. Card data path

```
secure field (component state) ─► secure_input.collect (sibling link, Sensitive)
   ─► engine CardCollector strategy:
        • direct: payment_method_data.card in confirm (default)
        • payment-method session: payment_method_data.card in PM-session confirm (v2)
        • (reserved) external vault strategy
```

## 5. Data minimization

- `change` carries `complete`, `empty`, `brand` and `error` only.
- The BIN prefix goes only element → controller (eligibility, co-badge).
- Values are kept after a failed attempt (so the customer can retry) and cleared after success.

## 6. Non-card fields of the card form

The cardholder name and the billing name are independent (M2 step 3a): the `cardholderName` element is a secure part and becomes `payment_method_data.card.card_holder_name`; `billing.address.first_name` and `last_name` come only from `confirm({ fields })`. Neither feeds the other, because a name typed in a secure element never reaches the merchant page and splitting a typed name is a heuristic we do not use. A split-field card form with a billing-required profile therefore shows three name inputs: the address element (step 3b) renders the billing first and last name and does not feed the card's name, so do not mount `cardholderName` next to it unless you want both ([24 §6](./24-form-builder.md#6-prefill-and-visibility), ADR-044). Billing, email and name requirements come from the form schema ([24](./24-form-builder.md)). The card form renders `requiresCardFields` with the secure components, and renders every other schema section with the form renderer.

## 7. Tokenization (v2 payment-method session)

**Built (M4a), verified only against the mock until the sandbox gates G1 to G7 pass ([22](./22-roadmap.md)).**

```
merchant server: creates the payment-method session (API key) and its sdkAuthorization
browser:
  const pms = await op.initPaymentMethodSession({ sdkAuthorization });
  const els = pms.elements({ appearance });
  els.create('cardNumber').mount('#number'); …
  const result = await pms.tokenize({ consent: 'accepted' });   // consent only when the customer agreed
engine:
  collect → POST /{prefix}/payment-method-sessions/{id}/confirm
           { payment_method_type: 'card', payment_method_data: { card: {…} },
             customer_acceptance?: { acceptance_type: 'online', accepted_at, online: { user_agent } } }
  → TokenizeResult { paymentMethod: { token, type: 'card', card: { brand?, last4, expiryMonth, expiryYear }, storage } }
```

```ts
type TokenizeResult =
  | { paymentMethod: TokenizedPaymentMethod; error?: undefined }
  | { error: OpError; paymentMethod?: undefined };
```

- **The one exception to "nothing sensitive to the page"** ([ADR-066](./21-decision-log.md), doc 07 §3): the token and the card summary appear in the `tokenize` reply only. The host-link reply schema is an allowlist; the snapshot (`{ id, state }`), events, telemetry, logs and errors never carry them. The security code is sent to the backend with the card (it is a required card field there).
- **Consent is explicit.** `customer_acceptance` is sent only for `consent: 'accepted'`. Without it the backend keeps the method for the session only (`storage: 'volatile'`).
- **No SDK-side 3DS.** The backend returns no next action for this confirm; one that appears gives `next_action_unsupported` and the method was stored all the same.
- The first success completes the session on this page (`session_completed` after); the backend does not enforce it. A lost answer is `payment_outcome_unknown`, not retryable.
- An expired session (`IR_37` or the expiry timer) maps to `session_expired`.
- **Setup without payment (v1):** the merchant creates a payment with amount 0 and `setup_future_usage: off_session`. The normal `PaymentSession.confirm()` sends `customer_acceptance` automatically because `payment_type` is a setup mandate.

## 8. Saved methods

- Built from E1 `customer_payment_methods` → `SavedPaymentMethod` ([07 §5.1](./07-merchant-api.md#51-common-base-shared-by-all-session-kinds)).
- Expired cards are shown disabled (`isExpired`).
- `requiresCvc` → a secure `cardCvc` is needed. In the payment element it renders inline under the selected card. In headless the merchant mounts `cardCvc` with `{ brand }`.
- The CVC is sent as `payment_method_data.card_token.card_cvc` (`CardToken` in the backend).

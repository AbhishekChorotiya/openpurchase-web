# 12 · Wallets and Express Checkout

## 1. Principles

1. **One provider per wallet behind one interface.** No wallet-specific branches in the engine or UI.
2. **Run the sheet where the user gesture happens.**
   - An SDK-rendered button runs the sheet in the element iframe.
   - A headless `session.wallets.start()` runs it in the merchant page via the loader's wallet bridge, and the token goes to the controller sealed (ADR-017).
3. **The server decides availability and the next step.** A wallet is available when:
   - it is enabled in the method list, **and**
   - a session token exists where one is needed (`no_session_token_received` means unavailable), **and**
   - the device can pay.

   After authorization, `sdk_next_action` chooses between `confirm` and `post_session_tokens`.
4. **Amounts come from the server.** Sheet totals are built from `intent_data.amount`, plus tax and shipping from `calculate_tax`.

## 2. Wallet provider interface

```ts
interface WalletProvider<Token = unknown, Authorization = unknown> {
  readonly type: WalletType;                                     // 'apple_pay' | 'google_pay' | 'paypal' | 'samsung_pay' | 'paze' | 'klarna' | 'amazon_pay'
  readonly needsSdkButton: boolean;                              // PayPal, Klarna, Paze render their own button
  parseSessionToken(wire: SessionTokenWire): Result<Token>;      // core, pure
  buildSheetRequest(ctx: WalletContext, token: Token): SheetRequest;  // core, pure (amounts, networks, contacts)
  toPaymentMethodData(auth: Authorization): PaymentMethodDataWire;    // core, pure
  extractContacts(auth: Authorization): WalletContacts;               // core, pure
}
interface WalletRuntime<Authorization> {                         // platform (web element / web bridge / RN)
  checkAvailability(request: SheetRequest): Promise<WalletAvailability>;
  renderButton?(container: HTMLElement, style: WalletButtonStyle): ButtonHandle;
  open(request: SheetRequest, hooks: SheetHooks): Promise<SheetOutcome<Authorization>>;  // must be called within user activation
}
interface SheetHooks {
  onShippingAddressChange(address: PartialAddress): Promise<SheetUpdate>;  // → merchant event and/or calculate_tax
  onShippingOptionChange(id: string): Promise<SheetUpdate>;
  onMerchantValidation?(validationUrl: string): Promise<unknown>;          // Apple Pay
}
```

The pure parts are shared with React Native. The runtimes are platform-specific.

## 3. Sequence

```
click (element button or merchant button → session.wallets.start)
  → merchant 'click' handler (element only; ≤ 1 s, may add line items/shipping options)
  → runtime.open(sheet)                       [synchronously within activation]
      ↔ merchant validation (Apple Pay): controller returns session_token_data / delayed fetch
      ↔ shipping change → merchant event → calculate_tax (if enabled) → SheetUpdate
  → authorization → controller (sibling link, or sealed via bridge)
  → engine by sdk_next_action:
        confirm               → POST /confirm with wallet payment_method_data (+ contacts)
        post_session_tokens   → POST /post_session_tokens → next_action invoke_sdk_client → continue
        { deny }              → fail wallet_denied
  → next-action engine (e.g. 3DS for Google Pay PAN_ONLY)
  → runtime completes the sheet (success/failure) as soon as the confirm result is known (Apple Pay ~30 s limit)
```

## 4. Wallet details (backend contracts)

| Wallet | Session token (`wallet_name`) | Confirm `payment_method_data.wallet` | Notes |
|---|---|---|---|
| Apple Pay | `apple_pay`: `session_token_data` (merchant session), `payment_request_data` (`country_code`, `currency_code`, `total`, `merchant_capabilities`, `supported_networks`, `merchant_identifier`), `delayed_session_token`, `sdk_next_action` | `apple_pay { payment_data, payment_method { display_name, network, type }, transaction_identifier }` | The server creates the merchant session only when `x-client-platform: web` and `x-merchant-domain` is set. Apple Pay JS in cross-origin iframes needs Safari 17+; older Safari has no Apple Pay element (no bridge) |
| Google Pay | `google_pay`: `merchant_info`, `allowed_payment_methods`, `transaction_info`, `shipping_address_required`, `email_required`, … or the third-party variant | `google_pay { type, description, info { card_network, card_details }, tokenization_data { type, token } }` | `paymentDataCallbacks` for shipping and tax |
| PayPal | `paypal`: `session_token`, `sdk_next_action`, `client_token`, `transaction_info` | `paypal_sdk { token }` or `paypal_redirect {}` | SDK path: `createOrder` → `post_session_tokens` → `invoke_sdk_client.order_id` |
| Samsung Pay (P1) | `samsung_pay`: `service_id`, `order_number`, `merchant`, `amount`, `allowed_brands`, … | `samsung_pay { payment_credential }` | The server requires `x-merchant-domain` on web |
| Paze (P1) | `paze`: `client_id`, `client_name`, `client_profile_id`, … | `paze { complete_response }` | The vendor UI needs space and is shown in the overlay |
| Klarna (P1) | `klarna`: `session_token`, `session_id` | `pay_later.klarna_sdk { token }` | |
| Amazon Pay (P2) | `amazon_pay` | `amazon_pay { checkout_session_id }` | |

**Status (M3 step 2b).** The controller prepares Google Pay when the host links, sends it `wallet.sheet` (Google's request built from E3 and the E5 charge total) or `wallet.unavailable`, and runs `wallet.authorize` through core's `runWalletFlow`. The loader counts that flow through `wallet.flow`, so a 3DS after the sheet can navigate. The host renders nothing until step 2c.

## 5. Express checkout element

```ts
elements.create('expressCheckout', {
  wallets: { apple_pay: 'show', google_pay: 'show', paypal: 'show' },
  order: ['apple_pay', 'google_pay', 'paypal'],
  buttons: { height: 48, type: 'buy', theme: 'auto' },
  collect: { email: true, shippingAddress: true },
  shippingOptions: [...],
  confirmation: 'auto',
});
```

- **Layout:** a responsive grid. Buttons that don't fit go behind "More options". Unavailable wallets are omitted. `ready` fires with the list of available wallets, so merchants can hide an empty section.
- **Contact collection:**
  - The merchant `collect` option **or** the server flags (`collect_*_details_from_wallets`, `always_collect_*`) turn on the corresponding sheet fields.
  - Contacts feed the form schema targets ([24 §6](./24-form-builder.md#6-prefill-and-visibility)), so required billing fields are satisfied by the wallet.
- **Events** (names follow the W3C Payment Request API): `click`, `shippingaddresschange`, `shippingoptionchange`, `cancel`, `confirm` (only for `confirmation: 'manual'`). Each mutating event exposes `event.detail.updateWith(promise)`, mirroring `PaymentRequestUpdateEvent.updateWith()`.
- **Manual confirmation:** the authorization is held for up to 60 s while the merchant does its own checks, then the merchant calls `session.confirm()`.
- **Amount integrity:**
  - If a shipping change or merchant update changes the total, the merchant must update the payment on its server and call `session.refresh()` before authorization.
  - At authorization, the engine compares the sheet total with the payment amount (+ tax + shipping) and fails with `wallet_amount_mismatch` on a difference.

## 6. Wallets inside the payment element

The same providers render at the top of the payment element.

- A wallet click starts its own flow; the merchant's pay button is not involved.
- The outcome is delivered as the session's `statuschange` event and, for redirect-style results, navigation to `returnUrl`.
- Merchants who need a promise can listen with `session.addEventListener('statuschange', …)`. This is the same mechanism headless merchants use.

## 7. Script loading

- `loadScript(url, { integrity?, timeoutMs: 10_000, signal })` checks the URL against a runtime allowlist as well as the CSP.
- Scripts are preloaded once the session token says the wallet is usable.
- A failed load makes that wallet `unavailable { reason: 'script_failed' }` and logs it. Other wallets are not affected.

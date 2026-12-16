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
  confirmation: 'auto',
});
```

- **Layout:** a responsive grid. Buttons that don't fit go behind "More options". Unavailable wallets are omitted. `ready` fires with the list of available wallets, so merchants can hide an empty section.
- **Contact collection:**
  - The merchant `collect` option **or** the server flags (`collect_*_details_from_wallets`, `always_collect_*`) turn on the corresponding sheet fields. `collect` has `email`, `billingAddress` and `shippingAddress`; no phone (its format is unverified, doc 22).
  - Contacts feed the form schema targets ([24 §6](./24-form-builder.md#6-prefill-and-visibility)), so required billing fields are satisfied by the wallet. Besides, what the merchant asked for with `collect` is written into the confirm even where the form does not list it: `email` to root `email`, `billingAddress` to `payment_method_data.billing` (address and name), `shippingAddress` to root `shipping` (address and name), because the backend accepts them on a client-authenticated confirm (checked in the backend source). The form wins any target it already writes (ADR-046); nothing is written for `customer_id`.
  - `collect` and `confirmation` travel in the `frame.expect` request, so no sheet can be built before them; they go to the controller only, never to the wallet page (a compromised wallet origin cannot widen what is collected).
- **Events:** `ready`, `click` (a notification), `cancel` (`reason: 'expired'` for a manual hold that ran out) and, for `confirmation: 'manual'` only, `approve`. The controller builds each event from its own state; the payload carries the wallet name and booleans, never a customer value, a token or a nonce. Session events: `confirmresult` (a payment that no merchant `confirm()` carries) and `error` (doc 07 §5.4).
- **Manual confirmation:** the request has no `PAYMENT_AUTHORIZATION` intent, so Google's sheet closes at the shopper's approval and `loadPaymentData` resolves with the data; the wallet page sends it to the controller, which holds it in memory for at most 60 s (`HOLD_MS`; ours, unrelated to Google's 30 s, because the sheet is closed) and then tells the loader, which fires `approve` once the hold is registered. `event.confirm()` finishes exactly that approval (like `PaymentResponse.complete()`); a plain `session.confirm()` keeps its meaning and is refused with `flow_in_progress` while an approval is held, so a card click can never become a wallet charge. After 60 s nothing is charged and `cancel { reason: 'expired' }` fires. A second authorization during a hold is refused, and the wallet page keeps its button off (and ignores clicks) until the controller says the approval is over. Destroying the element or the session ends the hold; a later `confirm()` gets the retryable value. A manual payment shows a decline in the merchant's page: there is no in-sheet error. The 3DS after the sheet runs under the same gate as an auto payment (the controller's `wallet.flow` brackets it), with no merchant `confirm()` needed.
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

## 8. Google Pay on the wallet page (step 2c, moved by ADR-049)

The wallet page `google-pay.html` ([ADR-049](./21-decision-log.md), served from the wallet origin and nested under the SDK-origin express frame) runs Google's script and button on its own document; the controller decides everything else. The page makes only vendor calls and relays what happens over link C, which only the page and the controller hold (doc 05). The runtime is the one built in step 2c, unchanged except that it renders into the page's document instead of a closed shadow root and takes no nonce.

- **Script:** `https://pay.google.com/gp/p/js/pay.js` is the only URL the host loads, with a 10 s timeout and an abort on destroy. No nonce is used: the page's own CSP (`script-src 'self' https://pay.google.com`, `style-src 'self' 'unsafe-inline'`) admits Google's script and styles, so the merchant's nonce is never read, passed on or seen by any SDK frame. Where Trusted Types is enforced, the URL goes through a policy named `openpurchase-wallet` that allows only that URL.
- **Button:** `createButton` into the wallet page's document (`buttonRootNode` is that document), so Google's styles never reach the merchant's page. Nothing is shown until Google answered `isReadyToPay` for the request the controller sent; `ready` then lists the wallets that can really pay, and the element is resized to the button height.
- **Click:** `loadPaymentData` is called synchronously inside Google's `onClick`, with no `await`, timer or link round trip before it, because the browser's popup rules need the user activation. The request is therefore cached beforehand from `wallet.sheet`. A click with no cached request opens nothing and reports `wallet.failed` `not_ready`. `wallet.click` is sent after the call.
- **Authorization:** `onPaymentAuthorized` sends `wallet.authorize` (Sensitive) and returns the controller's completion to Google. The host answers with an error itself after 25 s, below Google's limit; the controller's own deadline is shorter. The authorization is read, sent and forgotten.
- **Cancel:** Google's `CANCELED` status code becomes `wallet.cancel` with reason `user`; any other rejection becomes reason `error`. Only the enum crosses the link, never Google's message text. There is no `onPaymentDataChanged`: shipping is fixed.
- **Blocked styles:** if the page's `style-src` had neither a nonce nor `'unsafe-inline'`, Google's button would be 18 px tall and its click would never reach `onClick` [tested in Chromium, Firefox and WebKit, when the runtime ran on the merchant page]. The wallet page's declared header allows inline styles, so this cannot happen unless that header regresses; the guard stays for that case. The page listens for `securitypolicyviolation` on its document, removes the button, reports `ready` without Google Pay and sends `wallet.failed` `styles`.
- **Surcharge rule:** the wallet sheet cannot show a surcharge, so the controller fails closed and Google Pay is unavailable for a payment with surcharge details. Merchants must not enable wallets on a profile with surcharge rules.

Not covered by any test: Firefox and WebKit with the nested layout (popup, port transfer, a zero-height wallet frame resolving `isReadyToPay`), whether Google uses an in-page overlay instead of a popup in a button-height frame, the PRODUCTION domain check, Trusted Types enforcement in a browser, a real Google sheet and sign-in, real devices, and `buttonSizeMode: 'fill'` in a container without a fixed height.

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
| PayPal | `paypal`: `session_token` (the client id), `sdk_next_action`, `client_token`, `transaction_info` | `paypal_sdk { token }` (the order id) with `payment_experience: invoke_sdk_client`, or `paypal_redirect {}` | SDK path (§10): click → `post_session_tokens` (E9) → `invoke_sdk_client.order_id` → `onApprove` → confirm |
| Samsung Pay (P1) | `samsung_pay`: `service_id`, `order_number`, `merchant`, `amount`, `allowed_brands`, … | `samsung_pay { payment_credential }` | The server requires `x-merchant-domain` on web |
| Paze (P1) | `paze`: `client_id`, `client_name`, `client_profile_id`, … | `paze { complete_response }` | The vendor UI needs space and is shown in the overlay |
| Klarna (P1) | `klarna`: `session_token`, `session_id` | `pay_later.klarna_sdk { token }` | |
| Amazon Pay (P2) | `amazon_pay` | `amazon_pay { checkout_session_id }` | |

**Status (M3 step 2b; Apple Pay is §9).** The controller prepares Google Pay when the host links, sends it `wallet.sheet` (Google's request built from E3 and the E5 charge total) or `wallet.unavailable`, and runs `wallet.authorize` through core's `runWalletFlow`. The loader counts that flow through `wallet.flow`, so a 3DS after the sheet can navigate. The host renders nothing until step 2c.

## 5. Express checkout element

```ts
elements.create('expressCheckout', {
  wallets: { apple_pay: 'show', google_pay: 'show', paypal: 'hide' },
  order: ['apple_pay', 'google_pay', 'paypal'],
  buttons: { height: 48, type: 'buy', theme: 'auto' },
  collect: { email: true, shippingAddress: true },
  confirmation: 'auto',
});
```

- **Layout:** a responsive grid. Buttons that don't fit go behind "More options". Unavailable wallets are omitted. `ready` fires exactly once per mount (and once more after a remount), with the list of available wallets in the merchant's `order` (wallets it does not list follow in table order), so merchants can hide an empty section. The controller sends it when every wallet page has answered (available, unavailable or failed) or when a page's time limit of 5 seconds has passed, counted from the page's link; a page that never links is counted from the announcement. A wallet that becomes available after that does not fire `ready` again: its button appears, but the merchant's list is not updated (no new event; a merchant that needs it remounts the element). `order` also sets the button order in the express frame, done with CSS `order` because moving an iframe would reload it; `update({ order })` reorders the buttons live.
- **Contact collection:**
  - The merchant `collect` option **or** the server flags (`collect_*_details_from_wallets`, `always_collect_*`) turn on the corresponding sheet fields. `collect` has `email`, `billingAddress` and `shippingAddress`; no phone (its format is unverified, doc 22).
  - Contacts feed the form schema targets ([24 §6](./24-form-builder.md#6-prefill-and-visibility)), so required billing fields are satisfied by the wallet. Besides, what the merchant asked for with `collect` is written into the confirm even where the form does not list it: `email` to root `email`, `billingAddress` to `payment_method_data.billing` (address and name), `shippingAddress` to root `shipping` (address and name), because the backend accepts them on a client-authenticated confirm (checked in the backend source). The form wins any target it already writes (ADR-046); nothing is written for `customer_id`.
  - `collect` and `confirmation` travel in the `frame.expect` request, so no sheet can be built before them; they go to the controller only, never to the wallet page (a compromised wallet origin cannot widen what is collected).
- **Pages:** the express frame nests one wallet page for each wallet, Apple Pay's, Google Pay's then PayPal's (§8, §9, §10), and stacks the visible ones with a gap of 8 px. The pages follow the merchant's `order`, with unlisted wallets in table order, set with CSS `order`; `update({ order })` reorders them live.
- **Events:** `ready`, `click` (a notification), `cancel` (`reason: 'expired'` for a manual hold that ran out) and, for `confirmation: 'manual'` only, `approve`. The controller builds each event from its own state; the payload carries the wallet name and booleans, never a customer value, a token or a nonce. Session events: `confirmresult` (a payment that no merchant `confirm()` carries) and `error` (doc 07 §5.4).
- **Manual confirmation:** the request has no `PAYMENT_AUTHORIZATION` intent, so Google's sheet closes at the shopper's approval and `loadPaymentData` resolves with the data; the wallet page sends it to the controller, which holds it in memory for at most 60 s for Google and PayPal (`HOLD_MS`; ours, unrelated to Google's 30 s, because the sheet is closed; Apple's hold is the shared 25 s budget of §9) and then tells the loader, which fires `approve` once the hold is registered. `event.confirm()` finishes exactly that approval (like `PaymentResponse.complete()`); a plain `session.confirm()` keeps its meaning and is refused with `flow_in_progress` while an approval is held, so a card click can never become a wallet charge. After the hold's length nothing is charged and `cancel { reason: 'expired' }` fires. A second authorization during a hold is refused, and the wallet page keeps its button off (and ignores clicks) until the controller says the approval is over. Destroying the element or the session, or the closing of the page's link, ends the hold at once; a later `confirm()` gets the retryable value. Customer closing Apple's own sheet during a manual hold ends it too, and the merchant gets `cancel` (Google's and PayPal's sheets are closed during a hold, so a cancel there is ignored).
- **Single flight (ADR-055).** One start gate in the core decides for every entry point (the merchant's `confirm()` and `refresh()`, a wallet click, order, validation and authorization): the session must be `ready` and no wallet sheet or hold may be open, and one sheet at a time is open per session. A refused wallet click changes nothing and is not an error: the authorization meets the same gate. `session.refresh()` throws `flow_in_progress` while a sheet, an order or a hold is open (doc 07, doc 14). A sheet's lifecycle is a transition table (`session/wallets/sheet-machine.ts`): idle, open, ordering, authorized, held, confirming, closed; the 10 min cap is armed once at the click and carried through the orders, the flow and Google's invalid-data retry (a retry never restarts it; a cap that ran out under a flow closes the sheet at the flow's end), and the hold timer is per hold, both on the injected clock as elapsed time (so is `wallet.hold.resumed`'s `duration_ms`, counted in one-second ticks). Every click has a number, so a late Apple merchant-validation answer cannot fail a later click. A sheet of a released link is freed when its flow ends, and no sheet is issued for a released link or an ended session. Every sheet is bound to its link instance by an owner id (the controller makes one per link: frame, wallet, counter), and the page names the sheet in `wallet.click` and `wallet.cancel`, so a page cannot touch another page's sheet.
- **Busy push.** The core's `wallets.busy` store is true while no wallet button can start a payment (session busy, refreshing or ended, or a sheet occupied). The controller pushes it over link C (`wallet.busy { isBusy }`, once when the page's first `wallet.enabled` arrives, then on each change), together with its own collect flag: while the merchant's `confirm()` collects the card fields the engine is not busy yet, so the controller keeps the buttons off itself, and it asks `wallets.startRefusal('confirm')` before collecting, so a confirm the session would refuse costs the customer no collect and no frame freeze. The page's shell keeps the button's slot `inert` while the controller says busy, and independently while its own click flow is frozen (a hold, Apple's and PayPal's sheet); the two never lift each other. Nothing turns the button off at the click itself: the click's own start is what makes the session busy, and the push follows. A manual payment shows a decline in the merchant's page: there is no in-sheet error. The 3DS after the sheet runs under the same gate as an auto payment (the controller's `wallet.flow` brackets it), with no merchant `confirm()` needed.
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
- A failed load (ad-blocker, Brave Shields, no network) leaves that wallet out of the element's `ready` list and counts it in telemetry (`wallet.script.load_failed`); it raises no session `error`, because a merchant cannot act on it. Other wallets are not affected.

## 8. Google Pay on the wallet page (step 2c, moved by ADR-049)

The wallet page `google-pay.html` ([ADR-049](./21-decision-log.md), served from the wallet origin and nested under the SDK-origin express frame) runs Google's script and button on its own document; the controller decides everything else. The page makes only vendor calls and relays what happens over link C, which only the page and the controller hold (doc 05). The runtime is the one built in step 2c, unchanged except that it renders into the page's document instead of a closed shadow root and takes no nonce.

- **Script:** `https://pay.google.com/gp/p/js/pay.js` is the only URL the host loads, with a 10 s timeout and an abort on destroy. No nonce is used: the page's own CSP (`script-src 'self' https://pay.google.com`, `style-src 'self' 'unsafe-inline'`) admits Google's script and styles, so the merchant's nonce is never read, passed on or seen by any SDK frame. Where Trusted Types is enforced, the URL goes through a policy named `openpurchase-wallet` that allows only that URL.
- **Button:** `createButton` into the wallet page's document (`buttonRootNode` is that document), so Google's styles never reach the merchant's page. Nothing is shown until Google answered `isReadyToPay` for the request the controller sent; `ready` then lists the wallets that can really pay, and the element is resized to the button height.
- **Click:** `loadPaymentData` is called synchronously inside Google's `onClick`, with no `await`, timer or link round trip before it, because the browser's popup rules need the user activation. The request is therefore cached beforehand from `wallet.sheet`. A click with no cached request opens nothing and reports `wallet.failed` `not_ready`. `wallet.click` is sent after the call.
- **Authorization:** `onPaymentAuthorized` sends `wallet.authorize` (Sensitive) and returns the controller's completion to Google. The host answers with an error itself after 25 s, below Google's limit; the controller's own deadline is shorter. The authorization is read, sent and forgotten.
- **Cancel:** Google's `CANCELED` status code becomes `wallet.cancel` with reason `user`; any other rejection becomes reason `error`. Only the enum crosses the link, never Google's message text. There is no `onPaymentDataChanged`: shipping is fixed.
- **Blocked styles:** if the page's `style-src` had neither a nonce nor `'unsafe-inline'`, Google's button would be 18 px tall and its click would never reach `onClick` [tested in Chromium, Firefox and WebKit, when the runtime ran on the merchant page]. The wallet page's declared header allows inline styles, so this cannot happen unless that header regresses; the guard stays for that case. The page listens for `securitypolicyviolation` on its document, removes the button, reports `ready` without Google Pay and sends `wallet.failed` `styles`.
- **Surcharge rule:** the wallet sheet cannot show a surcharge, so the controller fails closed and Google Pay is unavailable for a payment with surcharge details. Merchants must not enable wallets on a profile with surcharge rules.

Firefox and WebKit run the `express-*` specs (the wallet pages load and link in both; Firefox needed the `strict-origin` referrer policy, doc 05 §3). Not covered by any test: popups and a zero-height wallet frame resolving `isReadyToPay` in Firefox and WebKit on a real sheet, whether Google uses an in-page overlay instead of a popup in a button-height frame, the PRODUCTION domain check, Trusted Types enforcement in a browser, a real Google sheet and sign-in, real devices, and `buttonSizeMode: 'fill'` in a container without a fixed height.

## 9. Apple Pay on the wallet page (step 3, ADR-051)

`apple-pay.html` runs on the wallet origin beside `google-pay.html`, nested under the same express frame. It uses Safari's own `ApplePaySession` and a CSS button, loads no script, and speaks link C like the Google page. The controller builds the request, decides the total and answers every event; the page makes only vendor calls.

- **Availability.** Safari 17 or later (a cross-origin frame cannot create a session before, and only the user agent tells without a click; the check lives in `apple/apple-browser-gate.ts` and only its verdict is used), `ApplePaySession` present and `canMakePayments()` true. Anything else: no button, `ready` without `apple_pay`, no E3 call for Apple. A Safari below 17 has no Apple Pay in the express element (a top-window fallback exists only on paper, ADR-051). The merchant's `wallets.apple_pay: 'hide'` has the same effect. The backend's Apple call has a cost (it calls Apple's servers), so it is made once when the page enables Apple (E3 with `apple_pay`) and once for each click (the merchant session); a payment-data refresh does not repeat the first.
- **Show rule.** The button shows when the backend returned an Apple entry, including the one it returns after retrying with the profile's configured domain, so a local run against the sandbox shows the button and fails later at validation. An E3 failure for Apple makes only Apple unavailable (`request_failed`), never Google. A recurring payment request or an entry without country or networks makes Apple unavailable (`recurring_unsupported`, `incomplete`); the SDK fails closed.
- **Button.** WebKit's `-apple-pay-button` appearance, set from data attributes of the button (`buttons.type`: `plain`, `buy`, `checkout` (`check-out`); `pay` shows `plain`; `theme`: `auto` and `dark` are black, `light` is white with an outline; height 40 to 55 px). The text follows the page's `lang`.
- **Click.** The request is cached from `wallet.sheet`. In the click handler the page calls `new ApplePaySession(version, request)` and `begin()` with nothing awaited before them (user activation), inside `try/catch`; a failure there is `wallet.cancel` with reason `error` and the button is usable again. `version` is the newest of 14, 12, 10, 6 and 3 that Safari supports. A click with no cached request reports `wallet.failed` `not_ready`.
- **Merchant validation.** `onvalidatemerchant` asks the controller (`wallet.validate`) for a fresh merchant session: one E3 call for Apple, never retried, under one 15 s deadline in the controller (the page waits 17 s), with `x-merchant-domain` from the loader's recorded host origin. The page hands the session to `completeMerchantValidation` and ignores `validationURL`. If there is none, the sheet is aborted, the merchant gets one `error` event with `wallet_setup_failed` ("the wallet could not be set up", the usual cause is a domain that is not registered with Apple), nothing is charged, and a later authorization of that sheet is refused.
- **Authorization and result.** `onpaymentauthorized` sends the token (`paymentData` as the JSON text Safari gave) and the contacts over link C as `Sensitive`; they leave the SDK only in the confirm body. `completePayment` is called after the controller's answer, never before: `success`, or `failure` with one error whose text comes from the SDK's catalog. A decline closes the sheet (whether Apple's sheet could keep it open for another card is unverified). A payment that needs a next action (3DS) answers `success`, because Apple has no neutral status and `failure` would say "Payment Not Completed" about a payment that can still be charged; the merchant's `confirmresult` carries the real outcome.
- **Contacts.** Requested from the backend's flags, the form's required fields and `collect`. `collect` never asks for a phone. Billing comes from `billingContact`; email, phone and shipping come from `shippingContact`. The country is upper-cased, `addressLines` fill `line1` to `line3`, and an empty `locality` falls back to `subLocality`. The sheet asks for `name` with `postalAddress`; whether Safari returns names with an address alone is unverified.
- **Manual confirmation has one budget.** Apple's session must be completed within about 30 s and cannot close at the approval, so the hold, the merchant's `event.confirm()` and the confirm itself share **25 s from the authorization**; the sheet stays open and shows the real result, with no early success. The page's backstop is 28 s. **Your `approve` handler must be fast** (a server round trip must fit in a few seconds): when the budget runs out nothing is charged, `cancel { reason: 'expired' }` fires and the sheet shows "Payment Not Completed". Google's and PayPal's manual hold is 60 s on a closed sheet; Apple's hold is this budget, and the customer closing Apple's sheet ends it at once.
- **Where it works.** The merchant's own checkout page must be the top-level page on a host registered with Apple, and that host must serve the Apple domain association file of whoever owns the merchant's Apple identity. One host serves one such file, so one host cannot serve two merchant IDs (Apple's Platform Integration Guide; Apple DTS threads 777004, 761550 and 774591; `research/applepay-domains/README.md`, ADR-051). **A checkout inside a cross-origin iframe is not supported:** the host the backend validates is the framing page's, and the payment fails after Face ID with "Payment Not Completed". Every page in the chain must be HTTPS, and the merchant must not block the `payment` permission (`Permissions-Policy: payment=()` or a `frame-src` that excludes the SDK origin, doc 20 §7). `localhost` and IP addresses cannot be verified by Apple: a local run shows the button and the sheet and fails at validation (doc 19 §4, playground README).
- **Not covered by any test:** everything that needs Safari or Apple, listed with the device test plan in doc 22: a real sheet, domain validation, Safari's gesture rules for a session in a frame, the sandbox flags, the contact rows without a shipping handler, the real CSS button in every `lang`.

## 10. PayPal on the wallet page (step 4, ADR-052)

`paypal.html` runs on the wallet origin beside the other two pages, nested under the same express frame. It loads PayPal's JS SDK v6 and its `<paypal-button>`, and speaks link C like the others. PayPal has no sheet: the page learns an order id the controller made, and hands back the one PayPal approved.

- **Default.** Shown, like the other wallets; `wallets: { paypal: 'hide' }` opts out, and then the page answers `wallet.enabled` with no wallet, never loads PayPal's script and costs no E3 call. The same answer is given in a browser the gate (`wallet-page/paypal/paypal-browser-gate.ts`, one isolated module like the Safari 17 gate of the Apple Pay page; both are capability gates, doc 04 §10) names: in-app browsers and web views (Facebook `FBAN`/`FBAV`, Instagram, Line, Pinterest, TikTok, QQ, an Android `; wv)` or an iOS user agent with no `Safari/`), Firefox on iOS (`FxiOS`) and on Android, the Google app on iOS (`GSA`), a standalone home-screen web app (`display-mode: standalone` or `navigator.standalone`) and Opera Mini. PayPal's popup cannot work or log in there; the list is Stripe's own for its express checkout PayPal button plus Firefox on Android, and a launch default that a real-device run may relax (doc 22). The page reports PayPal available only when PayPal's `findEligibleMethods` says it is eligible, the SDK was initialised before the 5 s wallet answer limit (`WALLET_ANSWER_LIMIT_MS`; a page that is not ready by then answers unavailable and shows no button later, so there is never a button without a `ready` that lists it), and the controller found no order tax or surcharge. The presentation mode is `auto`.
- **Script.** One URL, `https://<host>/web-sdk/v6.74.0/core`, an exact version in one constant, on the host of the build's environment (sandbox host in a development or `test` build, live host in a production build; the page does not take it from any message). It loads with a 10 s timeout, an abort on destroy and a Trusted Types script-URL policy named `openpurchase` allowing only that URL; a second mount on the same window finds the API and adds no second script.
- **Availability.** The sheet message carries the client id (the E3 entry's `session_token`; a value outside `[A-Za-z0-9_-]{8,200}` is never sent), the currency and the environment. The page checks that the environment is its own, `isBrowserSupportedByPayPal()`, `createInstance({ clientId, components: ['paypal-payments'] })` and `findEligibleMethods({ currencyCode })`, and shows the button only when PayPal is eligible. Any refusal or rejection is "not available": `ready` without PayPal and no error, as for Google. The controller makes PayPal unavailable before that when the payment has order tax or a surcharge, or when `collect` asks for anything (§5).
- **Button.** `<paypal-button>` in the page's document at the merchant's height (`style.height`); `buttons.type` `buy`, `pay` and `checkout` map to the element's `type`, `plain` leaves PayPal's own look, `theme` is ignored (PayPal's brand rules; nothing is injected or restyled). The exact attribute values are checked in the owner's sandbox run.
- **Click.** The first statement in the click handler asks the controller for the order (`wallet.order`, which is also the merchant's `click`), the second is `session.start({ presentationMode: 'auto' }, orderPromise)`: no await and no timer before it. The popup opens at once and shows PayPal's loading page until the order arrives. The button is off until the click ends. A click with no cached sheet opens nothing and reports `wallet.failed` `not_ready`.
- **Order (controller).** Takes the sheet (one at a time per session, single flight above), reads the payment again (E5) and compares it with the charge the sheet was issued for, then calls E9 once under a 20 s deadline (the page's backstop is 25 s). One order at a time, three per sheet; a cancel, a closed link or the deadline ends it and a late reply is ignored. A 200 without an order id, or with a next action other than `confirm`, is `wallet_setup_failed`. The order id lives in controller memory only.
- **Approval.** `onApprove` sends `wallet.authorize` with the order id alone and the sheet id of the click; the controller confirms with its own stored order id (`paypal_sdk.token`, `payment_experience: invoke_sdk_client`, the `connector` of the E3 entry) and a second approval of the same order confirms nothing. In manual mode the approval is held (60 s) and `approve` fires, as for Google. A refused approval (another order id, none made, amount changed) is a `session.error`: the popup is closed, so the customer sees nothing and the merchant must show the error.
- **Cancel and error.** `onCancel` is `wallet.cancel` `user`; PayPal's "Window is closed" error (the customer closed the popup early) is also `user`; any other error, a rejected order, a blocked popup or a throwing `start()` is `error`. One report per click (a later callback of the same click is ignored); an `error` adds one retryable `session.error` unless the controller already reported the order's failure.
- **Counted, not shown.** PayPal's unsupported browser (the gate or `isBrowserSupportedByPayPal`), a not-eligible answer, an init error and the 5 s limit each send `wallet.failed` with `browser`, `not_eligible`, `init` or `timeout`, once per page and never after the page answered with a button; the controller logs the reason enum in telemetry and reports no `session.error`.
- **Policy.** A Trusted Types violation (a policy name the header does not list) makes the page remove the button and send `wallet.failed` `policy` once; the controller logs the reason in telemetry and reports no `session.error` (the wallet is simply not in `ready`). Other violations are ignored.
- **Limits.** E9 has no connector field, so the order and the confirm can name different connectors for a merchant with two PayPal-capable connectors (owner gate). The buyer may change the shipping address inside PayPal and the SDK never learns it; whether the payment keeps the merchant's address after capture is an owner gate. PayPal's FraudNet script is blocked by the page's header (owner decision in doc 22). Braintree PayPal (client token, nonce) is not built.
- **Not covered by any test:** PayPal's real script, button, eligibility, popup and order (the e2e fake proves the wiring and the header); real devices. The canary (`apps/e2e/scripts/paypal-canary.js`, run by hand) covers only the script load, the policy names and the API's shape.

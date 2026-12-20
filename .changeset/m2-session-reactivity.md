---
"@openpurchase/js": minor
---

Add session reactivity to `PaymentSession`. `subscribe(listener)` and `getSnapshot()` expose a `PaymentSessionSnapshot` (a new frozen object after every snapshot, also after a refresh with equal content), and `on('statuschange' | 'expire' | 'paymentmethodschange', listener)` reports typed events (`statuschange` detail is `PaymentStatusChangeEvent`). No event fires at init and there is no `error` event. Behaviour changes: `state` is `'busy'` during every confirm; `statuschange` and `subscribe` listeners fire before `confirm()` settles; an expiry during a confirm gives `expire` (and `ConfirmResult.status === 'expired'`) but no `statuschange`. Listener errors go to `reportError`. The new interface members break hand-written implementations or fakes of `PaymentSession`. The loader limit is now 20 kB.

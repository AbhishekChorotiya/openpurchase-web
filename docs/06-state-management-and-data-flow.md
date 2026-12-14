# 06 · State Management and Data Flow

## 1. Principles

1. **Single writer.** Every piece of state has one owner that can write it. Everyone else reads projections.
2. **Data flows one way.** API → session engine → snapshots and views → surfaces. Surfaces send **commands** back up; they never write state directly.
3. **Flows are explicit finite state machines.** Session, confirm, next action and field state have named states, with pure transitions and effects described as data.
4. **Derive, don't store.** Computed values are selectors.
5. **Sensitive data is local and short-lived.** Card input lives only in the secure field's component state. It is copied into a request during `collect` and dropped after the call.
6. **Framework-agnostic.** Stores and machines are in `@openpurchase/core`, and UI frameworks only bind to them.

These are the patterns of unidirectional data flow (Flux/Elm architecture) and statecharts (Harel). We use **XState v5** for the session lifecycle (payment flows are async functions that report into it, ADR-035) and **Zustand** (`zustand/vanilla`) for readable data, both framework-agnostic ([26 §6](./26-tech-stack.md#6-state-xstate-for-flows-zustand-for-data)).

## 2. Ownership

| Data | Owner (writer) | Lives in | Readers |
|---|---|---|---|
| Publishable key, profile, API base URL | Loader config | loader, then controller | engine |
| Credential | **Session engine** | controller memory only | API client |
| Payment summary, methods, saved methods (masked) | Session engine | controller | merchant (snapshot), elements (view) |
| Server prefill (`intent_data` billing/email) | Session engine | controller | elements (as form defaults); **never** the merchant page |
| SDK config, compiled forms | **Forms engine** (`session/forms-engine.ts`, owned by the session engine) | controller | elements (a `FormSchema` view), merchant (schema without prefill, M2 step 3a). The compiled form's implicit values (`CompiledForm.implicit`, `Sensitive`) never leave the controller |
| Wallet session tokens | Session engine | controller | the element hosting that wallet; wallet bridge (sheet request only) |
| Flow state (confirm, tokenize, next action) | Session engine | controller | merchant (`statuschange`, result), elements (`flow.state`) |
| Element options, appearance, locale | Loader (validated) | loader + element | that element |
| Input values (card, form fields), save consent | **Element** | element component state | engine, only during collect |
| Field validity | Element | element | loader (`change`), engine (`field.state`) |
| Overlay visibility, scroll lock | Loader | loader | – |

## 3. Primitives (core)

```ts
// Flows: XState machines with injected effects
import { setup, createActor, fromPromise } from 'xstate';

export const confirmMachine = setup({
  types: {} as { context: ConfirmContext; events: ConfirmEvent; input: ConfirmInput },
  actors: {
    collectInputs: fromPromise<CollectedInputs, CollectRequest>(async () => { throw new Error('provided by engine'); }),
    submitConfirm: fromPromise<PaymentWire, ConfirmRequestWire>(async () => { throw new Error('provided by engine'); }),
  },
}).createMachine({ /* states in §4.2 */ });

// The engine provides real effects (ports, providers); tests provide fakes.
const actor = createActor(
  confirmMachine.provide({ actors: { collectInputs: fromPromise(({ input }) => collect(input)), submitConfirm: … } }),
  { input, clock: ports.clock },
);

// Data: Zustand vanilla store owned by the engine; readers get a read-only view
// (core/session/snapshot-store.ts)
import { createStore } from 'zustand/vanilla';
export function createSnapshotStore(initial: SessionSnapshot) {
  const store = createStore<SessionSnapshot>()(() => Object.freeze(initial));
  return {
    readable: { getState: store.getState, subscribe: store.subscribe },  // handed out (ReadableStore)
    write: (next: SessionSnapshot) => store.setState(Object.freeze(next), true), // stays in the engine
  };
}
```

- Owners export only the read-only view plus intent functions. `setState` never leaves the owning module.
- Machines publish to stores: a machine's state changes are projected into the snapshot store, so readers never reach into actors.
- Bindings:
  - React / React Native: `useStore(store, selector)` from `zustand` and `useSelector(actor, selector)` from `@xstate/react`, wrapped in `@openpurchase/core-react` hooks.
  - Merchant bindings for other frameworks: `subscribe` + `getSnapshot` ([27](./27-frameworks-ssr-ssg.md)).
  - Vanilla JS: `subscribe`.
- **Merchant-side reactivity (M2 step 2).** The loader proxy mirrors the controller's snapshots. `session.subscribe(listener)` and `session.getSnapshot()` expose the mirror (`PaymentSessionSnapshot`: a new top-level frozen object after every snapshot, also after a refresh with equal content; the same object otherwise; the freeze is shallow). On each snapshot the loader assigns the mirror, runs the `subscribe` listeners, then the typed events. Listener errors are reported through `reportError` and never stop the other listeners or the controller link. `destroy()` tears everything down first, then publishes a final `state: 'destroyed'` snapshot once, then clears the listeners.
- **Live `state` and ordering.** `state` is `'busy'` during every confirm. `statuschange` and `subscribe` listeners fire before `confirm()` settles (FIFO). An expiry during a confirm emits `expire` (and `ConfirmResult.status === 'expired'`) but no `statuschange`.
- **Form values** are held by one React Hook Form `useForm` per rendered form in the frame that renders it ([26 §7](./26-tech-stack.md#7-forms-react-hook-form-owner-decision-adr-039)). The element owns it; the engine reads it only through `form.collect`.

## 4. Machines

### 4.1 Session ([25 §6](./25-headless-architecture.md#6-session-lifecycle-engine-state-machine))

`created → loading → ready ⇄ busy → completed`, `ready ⇄ refreshing`, plus `failed`, `expired`, `destroyed`. `refreshing` is internal (merchants see `ready`); a confirm or refresh can start only from `ready`, so they never overlap.

- **Required for `ready`:** the client list (E1).
- **Streamed:** SDK config (E2) and wallet tokens (E3).
- **M1:** E2 is requested once at init, in parallel with E1, and held inside the engine. It does not change the snapshot and emits no public events; only telemetry (`forms.config_loaded`, `forms.config_unavailable`).
- **M2 step 1:** the forms engine reads E2 and the E1 prefill when a confirm runs: `compile(request)` waits for the E2 slot at most 1.5 s (`slot.whenSettled`, on the injected clock), memoizes the config-only part per `SdkConfig` object, and `runConfirm` compiles and validates **before** it collects the secure card fields. `refresh()` restarts the E2 slot beside E1 and replaces the prefill. Form values reach the engine only as `Sensitive` through engine-internal `ConfirmOptions.forms.values` until the public API (step 3a).

### 4.2 Confirm

The logical model of `runConfirm` and the next-action loop. They are built as async functions, not as a machine (ADR-035); only `flow.start` and `flow.end` / `flow.expired` reach the session machine.

```
idle ─confirm─► validating ─✗─► failed(integration|validation)
                 └─► collecting (secure inputs + form values, parallel, 5 s timeout)
                        └─► submitting ─network error─► reconciling
                               ├─ 4xx ─► failed(api)
                               └─► evaluating
                                     ├─ succeeded|pending ─► completed
                                     ├─ action_required ─► acting(view) ─► reconciling
                                     └─ failed ─► failed(payment) (session back to ready for retry)
reconciling ─(retrieve; poll policy)─► completed | failed | acting (new next_action)
```

- **Single flight:** a second `confirm` while busy rejects with `flow_in_progress`.
- **Cancellation:** every flow has an `AbortController`. `destroy` and dismissal abort it. Expiry does not: the session never expires while `busy` (a 3DS challenge is not cut off), and `ready` checks the expiry again when the flow ends.
- **Idempotency:** a confirm POST is never retried. A lost response leads to reconciliation instead.
- Every transition emits `payment.flow.transition`.

### 4.3 Field (element)

```
pristine ─input─► editing ─blur─► touched
```

- Errors show on blur or submit.
- One exception: a definitely-invalid complete value shows an error immediately (e.g. a Luhn failure at full length).

## 5. Data flows

**Built so far (M1 step 1, refresh state added later):** a refresh moves the machine to `refreshing`, which alone accepts `list.refreshed`, `refresh.end` and the refresh's `flow.expired`, so an expired secret seen on refresh (IR_08, IR_52) ends the session; the expiry timer keeps running, and a refresh that outlives the expiry resolves `session_expired`. `destroy()` aborts a refresh in flight (and its request): it rejects with `session_destroyed` and its late list is never adopted. Every gateway call takes an optional `signal`, so an abort stops the request and its retries; the reconcile after an unclear confirm outcome stops on destroy (`authentication_cancelled`) and on the confirm deadline (`unknown`). `refresh()` while a flow or another refresh runs throws `flow_in_progress`; a failed refresh keeps the old list and resolves `{ error }`; a terminal status completes the session. The snapshot projection no longer skips list-only changes. Saved methods and their private data (wire payment method type, `requires_cvv`, guest flag, mandate flag) live on `PaymentMethodList` in the machine context. `retrievePayment(config)` is a separate engine export: one E5 call with `force_sync`, mapped like a confirm result, never cached.

### 5.1 Boot

```
initPaymentSession ─► engine: loading ─► E1 ─► snapshot (payment, methods, saved)  ─► loader proxy cache ─► resolve()
                                         E2 ─► compile forms (lazy per method)
                                         E3 ─► wallet tokens ─► availability
                                         ─► session.snapshot, then session.event (paymentmethodschange if wallets/forms change availability)
```

### 5.2 Projections

`projectSessionForElement(type, engineState)` returns only what that element type needs:

| Element type | Receives |
|---|---|
| `cardCvc` | expected CVC length |
| `cardNumber` | allowed networks |
| `payment` | methods, saved methods, form schemas, wallet tokens |

Projections reduce data exposure and message size.

### 5.3 Input → events

```
keystroke ─► secure field local state ─► core validation ─► field store {complete, brand, error}
   ├─► (rAF-coalesced) element.changed ─► loader ─► merchant 'change'
   └─► field.state ─► engine (BIN prefix → eligibility / co-badge, P1)
```

### 5.4 Confirm with the address element (built, M2 step 3b)

`session.confirm` compiles and validates first (zero requests on a refusal). For a new card with an address element mounted, the controller then asks the form frame (`form.collect`) and merges per id: the server's value, the `defaultValues`, `confirm({ fields })`, then the customer's entries in the element for the ids it renders ([07 §7.4](./07-merchant-api.md#74-billing-precedence-merged-last-wins), ADR-044). The frame validates with the same core `validateForm`; if it refuses, the controller calls `form.errors`, the loader focuses the frame and `confirm` resolves `requires_payment_method` with the first refused field. A live frame that does not answer in time resolves the same way (retryable, no field id); a closed frame is skipped; a saved card never asks. Prefill (the server's billing and email) is the lowest layer and is shown as the frame's defaults only.

### 5.4a Confirm with the payment element (built, M2 step 4)

The payment frame owns the selection (ADR-045): a local reducer `(state, event) -> { state, effects }` with pure derivations (the effective selection is derived from the intent and the lists, never stored). The engine keeps no selection. `session.confirm` decides the mode in the controller, never from a flag sent by the page:

| Mode | When | Selection comes from |
|---|---|---|
| explicit (headless) | `paymentMethod` is given: `{ savedPaymentMethodId, cvcFrameId? }` or `{ type, save? }` | the params; the payment frame is bypassed for the selection and verifies the key it is asked for |
| payment element | `paymentMethod` absent and a payment frame is linked | `payment.collect` reply |
| card elements | absent and card elements linked | none: a new card |
| nothing mounted | none of the above | `IntegrationError('unknown_payment_method')` |

```
session.confirm() ─► controller: return_url check (redirect methods) ─► form.collect (address frames) ∥ payment.collect
payment frame freezes ─► { selection, values (Sensitive), edited, saveRequested }   (or notReady, or errors)
controller: selection must still be listed and usable (list identity, B6) ─► engine.confirm({ paymentMethod, saveConsent })
engine: validate form ─► collect secure parts (secure_input.collect carries the selection key) ─► buildConfirmRequest ─► POST
```

The frame freezes from `payment.collect` until the confirm settles (`payment.settled` thaws it), so a click cannot change the selection between collect and POST. The secure collect carries the selection key and the frame answers only for that key; a mismatch is refused. The controller compares the list identity it held when it asked the frame with the engine's current lists; a stale answer resolves `requires_payment_method` with `payment_method_unavailable` (retryable) with zero requests, and the frame is told (`payment.stale`, `payment.errors`). `consentFor` (core `domain/consent.ts`) is the one function that decides what the frame shows and what the confirm sends ([10 §4.3](./10-backend-api-contracts.md)); the frame sends only whether the box is ticked.

### 5.5 Refresh

```
merchant server updates the payment ─► session.refresh() ─► engine re-fetches E1 (+E2/E3) ─► recompiles forms
  ─► new snapshot + views ─► selections kept when still valid ─► session.event: statuschange / expire / paymentmethodschange (derived from previous vs next snapshot)
```

A new credential means a new session. Credentials are not swapped in place, which avoids mixing data from two payments.

## 6. Persistence

| Data | Storage |
|---|---|
| Credentials, card data, API responses, prefill | Never persisted |
| Telemetry not yet sent | Memory; ≤ 50 redacted events spilled to `sessionStorage` before navigation |
| Locales, tokens, icons | HTTP cache (immutable hashed URLs) |

## 7. Not allowed

- Two writers for one store.
- Stored derived booleans.
- Module-level mutable singletons in core.
- Reading another frame's state other than through messages.
- Loops built on timers without an `AbortSignal` and a maximum.

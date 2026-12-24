// The payment frame's model: the one place the reducer, the view, the per-method projections and the entries meet.
// Effects run in `dispatch`, outside React; the UI reads `getSnapshot()` and sends events. The frame answers the
// controller from here: `payment.collect` freezes it for the selection it answers, and the card or the security code is
// released only for that same key.
import { createFormModel, type FormModel } from "../../shared/form-render/form-model.js";
import type { Projection, ProjectReply } from "../../shared/form-render/types.js";
import type { LatestRequest } from "../../shared/frame/latest-request.js";
import type { SelectionKey } from "../../shared/protocol/messages/controller-payment.js";
import type { StripHint } from "../../shared/protocol/messages/host-payment.js";
import { paymentMessage } from "../payment-text.js";
import {
  availableFor,
  isCollapsible,
  type PaymentChange,
  type PaymentOptions,
  type PaymentView,
  withStrip,
} from "../selection/selection-view.js";
import {
  type Event,
  INITIAL_STATE,
  type MethodRef,
  reduce,
  sameKey,
} from "../selection/reducer.js";
import type { createMethodProjections } from "./method-projections.js";
import {
  type CardInputs,
  type CollectCardReply,
  type CollectCardRequest,
  collectCardParts,
  type CollectReply,
  createCollectAnswer,
} from "./payment-answers.js";
import { createPaymentEffects } from "./payment-effects.js";
import { applyFieldErrors, type ShownErrors } from "./payment-errors.js";
import { createPaymentForms } from "./payment-forms.js";
import { derivePaymentSnapshot, type PaymentSnapshot } from "./payment-snapshot.js";
import { createViewStore } from "./view-store.js";

/** The longest a frozen frame waits for `payment.settled`; a confirm that never reports must not lock it for good. */
export const FREEZE_SAFETY_MS = 150_000;

type ProjectRequest = Parameters<Parameters<typeof createMethodProjections>[0]["request"]>[0];

/** What the UI may send; the model sends the rest (list, freeze, thaw, clear, completed). */
type UiEvent = Extract<
  Event,
  { type: "select.method" | "select.saved" | "consent" | "cvc" | "card" }
>;

export interface PaymentStoreDependencies {
  requestView: (signal: AbortSignal) => Promise<PaymentView>;
  requestProject: (payload: ProjectRequest, signal: AbortSignal) => Promise<ProjectReply>;
  enrich: (
    reply: ProjectReply,
    locale: string,
    requestedCountry: string | undefined,
  ) => Promise<Projection>;
  locale: () => string;
  /** Names of what could not load, for the merchant's console. */
  report: (issues: string[]) => void;
  /** A polite announcement for screen readers. */
  announce: (text: string) => void;
  /** The public change, sent only when it differs from the last one. */
  emitChange: (change: PaymentChange) => void;
  cardInputs: CardInputs;
}

export interface PaymentStore {
  readonly values: FormModel;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PaymentSnapshot;
  /** The projection of a method the frame shows a form for; it is asked for on first use. */
  projectionOf: (method: MethodRef) => LatestRequest<string, Projection>;
  dispatch: (event: UiEvent) => void;
  /** The full effective options (`element.options`). */
  setOptions: (options: PaymentOptions) => void;
  /** `element.strip`: what the loader knows of the wallet strip above this element. */
  setStrip: (strip: StripHint) => void;
  /** `element.collapse`: closes the open method in an accordion or a list, and does nothing in tabs. */
  collapse: () => void;
  /** `element.clear`. */
  clear: () => void;
  /** `session.view` completed: the entries clear (doc 09 §4). */
  completed: () => void;
  /** `payment.stale`: the lists or the address element's claim changed. */
  refresh: () => void;
  relocalize: () => void;
  collect: () => Promise<CollectReply>;
  collectCardParts: (request: CollectCardRequest) => CollectCardReply;
  showErrors: (errors: ShownErrors) => void;
  /** `payment.settled`: the confirm is over, the frame takes edits again. */
  settled: () => void;
  dispose: () => void;
}

export function createPaymentStore(dependencies: PaymentStoreDependencies): PaymentStore {
  const values = createFormModel();
  const listeners = new Set<() => void>();
  let given: PaymentOptions = {};
  let strip: StripHint | undefined;
  // The lists derive from the options with the PayPal row's exclusion for the strip (doc 12).
  let options: PaymentOptions = given;
  let state = INITIAL_STATE;
  let issue: PaymentSnapshot["issue"];

  const views = createViewStore({
    request: dependencies.requestView,
    locale: dependencies.locale,
    onUnavailable: () => {
      dependencies.report(["payment: methods unavailable"]);
    },
  });
  const { projections, syncPanels, syncCountry } = createPaymentForms({
    request: dependencies.requestProject,
    enrich: dependencies.enrich,
    locale: dependencies.locale,
    report: dependencies.report,
    values,
    current: () => snapshot,
    dispatch: dispatchEvent,
  });

  const derive = (): PaymentSnapshot =>
    derivePaymentSnapshot({
      view: views.get(),
      merchantOptions: given,
      listOptions: options,
      strip,
      state,
      issue,
    });

  let snapshot = derive();

  const effects = createPaymentEffects({
    current: () => snapshot,
    listOptions: () => options,
    values,
    projections,
    cardInputs: dependencies.cardInputs,
    announce: dependencies.announce,
    emitChange: dependencies.emitChange,
    releaseAfterMs: FREEZE_SAFETY_MS,
    release: settled,
  });

  function relist(): void {
    options = withStrip(given, strip);
    const view = views.get();
    if (view) dispatchEvent({ type: "list", available: availableFor(view, options) });
    else refreshSnapshot();
  }

  function refreshSnapshot(): void {
    const before = snapshot.key;
    snapshot = derive();
    // The effective selection moved (a pick, or a list that removed it): what was shown about the old one goes.
    if (!sameKey(before, snapshot.key)) {
      issue = undefined;
      snapshot = derive();
    }
    // A method's form is asked for the first time it is the selection.
    if (snapshot.effective.kind === "method") projections.forMethod(snapshot.effective.method);
    for (const listener of [...listeners]) listener();
  }

  function dispatchEvent(event: Event): void {
    const before = state.frozen;
    const step = reduce(state, event);
    state = step.state;
    if (state.frozen !== before || event.type === "freeze")
      effects.syncFreezeTimer(state.frozen !== undefined);
    refreshSnapshot();
    effects.run(step.effects);
  }

  values.subscribe(() => {
    syncPanels();
    syncCountry();
    effects.publish();
  });

  views.onApply((view) => {
    dispatchEvent({ type: "list", available: availableFor(view, options) });
    syncPanels();
  });

  function settled(): void {
    dispatchEvent({ type: "thaw" });
    // Reports that arrived while frozen were dropped.
    syncPanels();
  }

  function freezeFor(key: SelectionKey): void {
    issue = undefined;
    dispatchEvent({ type: "freeze", key });
  }

  function showIssue(next: PaymentSnapshot["issue"]): void {
    issue = next;
    refreshSnapshot();
    effects.publish();
  }

  return {
    values,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    projectionOf: projections.forMethod,
    dispatch: dispatchEvent,
    setOptions(next) {
      given = next;
      values.setDefaults(next.defaultValues);
      relist();
    },
    setStrip(next) {
      strip = next;
      relist();
    },
    collapse() {
      if (isCollapsible(options.layout)) dispatchEvent({ type: "collapse" });
    },
    clear: () => {
      dispatchEvent({ type: "clear" });
    },
    completed: () => {
      dispatchEvent({ type: "completed" });
    },
    refresh() {
      views.refresh();
      projections.refreshAll();
    },
    relocalize: projections.relocalize,
    collect: createCollectAnswer({
      current: () => snapshot,
      values,
      projections,
      announce: dependencies.announce,
      reportNothingSelected: () => {
        showIssue("select");
      },
      freeze: freezeFor,
      thaw: settled,
    }),
    collectCardParts: (request) => collectCardParts(snapshot, dependencies.cardInputs, request),
    showErrors(errors) {
      const unplaced = applyFieldErrors(errors, snapshot, values, projections);
      if (unplaced !== undefined) showIssue(unplaced);
      if (errors.length > 0) dependencies.announce(paymentMessage("payment.errors.summary"));
    },
    settled,
    dispose() {
      effects.stop();
      views.dispose();
      projections.dispose();
      listeners.clear();
    },
  };
}

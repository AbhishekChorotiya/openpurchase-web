// The payment frame's model: the one place the reducer, the view, the per-method projections and the entries meet.
// Effects run in `dispatch`, outside React; the UI reads `getSnapshot()` and sends events. The frame answers the
// controller from here: `payment.collect` freezes it for the selection it answers, and the card or the security code is
// released only for that same key.
import { markSensitive } from "@openpurchase/core/lib";
import type { RefObject } from "react";
import type * as z from "zod/mini";

import { createFormModel, type FormModel } from "../../shared/form-render/form-model.js";
import type { Projection, ProjectReply } from "../../shared/form-render/types.js";
import type { LatestRequest } from "../../shared/frame/latest-request.js";
import type {
  controllerToPayment,
  SelectionKey,
} from "../../shared/protocol/messages/controller-payment.js";
import type { StripHint } from "../../shared/protocol/messages/host-payment.js";
import type { CardElementHandle } from "../../shared/card-inputs/card-element.jsx";
import type { SplitFieldHandle } from "../../shared/card-inputs/split-field-element.jsx";
import { methodLabel, paymentMessage, savedLabel } from "../payment-text.js";
import {
  availableFor,
  changeEvent,
  type ConsentView,
  consentView,
  type Effective,
  effectiveSelection,
  isCollapsible,
  isSaveRequested,
  effectiveKey,
  orderedMethods,
  orderedSaved,
  type PaymentChange,
  type PaymentOptions,
  type PaymentView,
  type ViewMethod,
  type ViewSaved,
  withStrip,
} from "../selection/selection-view.js";
import {
  type Event,
  INITIAL_STATE,
  type MethodRef,
  panelKey,
  reduce,
  sameKey,
  type State,
} from "../selection/reducer.js";
import { createMethodProjections, panelOf } from "./method-projections.js";
import { createViewStore } from "./view-store.js";

/** The longest a frozen frame waits for `payment.settled`; a confirm that never reports must not lock it for good. */
export const FREEZE_SAFETY_MS = 150_000;

type Requests = (typeof controllerToPayment)["requests"];
type CollectReply = z.input<Requests["payment.collect"]["response"]>;
type CollectCardRequest = z.output<Requests["secure_input.collect"]["request"]>;
type CollectCardReply = z.input<Requests["secure_input.collect"]["response"]>;
type ShownErrors = z.output<Requests["payment.errors"]["request"]>["errors"];
type ProjectRequest = Parameters<Parameters<typeof createMethodProjections>[0]["request"]>[0];

/** What the UI may send; the model sends the rest (list, freeze, thaw, clear, completed). */
type UiEvent = Extract<
  Event,
  { type: "select.method" | "select.saved" | "consent" | "cvc" | "card" }
>;

export interface PaymentSnapshot {
  readonly view: PaymentView | undefined;
  /** The merchant's options, and the wallet strip's hint (none: no strip). */
  readonly options: PaymentOptions;
  readonly strip: StripHint | undefined;
  readonly state: State;
  /** The methods and saved cards to show, in order; expired saved cards included (shown disabled). */
  readonly methods: readonly ViewMethod[];
  readonly saved: readonly ViewSaved[];
  readonly effective: Effective;
  readonly key: SelectionKey | undefined;
  readonly consent: ConsentView;
  readonly isSaveRequested: boolean;
  readonly isFrozen: boolean;
  /** Shown apart from any field: nothing is selected, or a refused id has no field in this frame. */
  readonly issue: "select" | "summary" | undefined;
}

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
  /** The card inputs and the saved card's security code input, attached by the UI that renders them. */
  cardInputs: {
    readonly card: RefObject<CardElementHandle | null>;
    readonly cvc: RefObject<SplitFieldHandle | null>;
  };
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

const EMPTY_CHANGE: PaymentChange = {
  complete: false,
  empty: true,
  selected: null,
  saveRequested: false,
};

const NOT_READY = { notReady: true as const };

export function createPaymentStore(dependencies: PaymentStoreDependencies): PaymentStore {
  const values = createFormModel();
  const listeners = new Set<() => void>();
  let given: PaymentOptions = {};
  let strip: StripHint | undefined;
  // The lists derive from the options with the PayPal row's exclusion for the strip (doc 12).
  let options: PaymentOptions = given;
  let state = INITIAL_STATE;
  let issue: PaymentSnapshot["issue"];
  let freezeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastChange = JSON.stringify(EMPTY_CHANGE);
  let isDisposed = false;

  const views = createViewStore({
    request: dependencies.requestView,
    locale: dependencies.locale,
    onUnavailable: () => {
      dependencies.report(["payment: methods unavailable"]);
    },
  });
  const projections = createMethodProjections({
    request: dependencies.requestProject,
    enrich: dependencies.enrich,
    locale: dependencies.locale,
    onUnavailable: () => {
      dependencies.report(["payment: schema unavailable"]);
    },
    onApply: (projection) => {
      values.seed(projection);
      // A form with no field to seed still reports that it settled.
      syncPanels();
    },
  });

  function derive(): PaymentSnapshot {
    const view = views.get();
    const effective: Effective = view ? effectiveSelection(state, view, options) : { kind: "none" };
    const consent: ConsentView = view
      ? consentView(effective, view, options)
      : { consent: { kind: "none" }, isTermsShown: false };
    return {
      view,
      options: given,
      strip,
      state,
      methods: view ? orderedMethods(view, options) : [],
      saved: view ? orderedSaved(view, options) : [],
      effective,
      key: effectiveKey(effective),
      consent,
      isSaveRequested: isSaveRequested(state, effective, consent),
      isFrozen: state.frozen !== undefined,
      issue,
    };
  }

  let snapshot = derive();

  function relist(): void {
    const view = views.get();
    if (view) dispatchEvent({ type: "list", available: availableFor(view, options) });
    else refreshSnapshot();
  }

  /** The first shown error of the selected method's form, in schema order, worded by the projection's generic messages. */
  function shownError(current: PaymentSnapshot): PaymentChange["error"] {
    if (current.effective.kind === "none") {
      return issue === "select"
        ? { code: "field_required", message: paymentMessage("payment.select.required") }
        : undefined;
    }
    if (current.effective.kind === "saved") return undefined;
    const projection = projections.peek(current.effective.method)?.get();
    for (const field of projection?.fields ?? []) {
      const code = values.errorOf(field.id);
      if (code !== undefined && projection) {
        return { code, field: field.id, message: projection.messages[code] };
      }
    }
    return undefined;
  }

  function publish(): void {
    const { view, effective } = snapshot;
    if (!view || isDisposed) return;
    const change = changeEvent(state, effective, view, options, shownError(snapshot));
    const key = JSON.stringify(change);
    if (key === lastChange) return;
    lastChange = key;
    dependencies.emitChange(change);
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

  function announceSelected(): void {
    const { effective } = snapshot;
    if (effective.kind === "method") {
      dependencies.announce(
        paymentMessage("payment.method.selected", {
          method: methodLabel(paymentMessage, effective.method.type),
        }),
      );
    } else if (effective.kind === "saved") {
      dependencies.announce(
        paymentMessage("payment.method.selected", {
          method: savedLabel(paymentMessage, effective.saved),
        }),
      );
    }
  }

  function clearTyped(): void {
    values.clear();
    dependencies.cardInputs.card.current?.clear();
    dependencies.cardInputs.cvc.current?.clear();
  }

  function dispatchEvent(event: Event): void {
    const before = state.frozen;
    const step = reduce(state, event);
    state = step.state;
    if (state.frozen !== before || event.type === "freeze") {
      clearTimeout(freezeTimer);
      freezeTimer =
        state.frozen === undefined
          ? undefined
          : setTimeout(() => {
              settled();
            }, FREEZE_SAFETY_MS);
    }
    refreshSnapshot();
    for (const effect of step.effects) {
      switch (effect.type) {
        case "change":
          publish();
          break;
        case "announce":
          if (effect.what === "selected") announceSelected();
          else dependencies.announce(paymentMessage("payment.select.required"));
          break;
        case "clear":
          clearTyped();
          break;
        default: {
          const unreachable: never = effect;
          return unreachable;
        }
      }
    }
  }

  /** What each method's form reports, recomputed from its projection and the entries: the UI sends none of it. */
  function syncPanels(): void {
    for (const method of state.available.methods) {
      const projection = projections.peek(method)?.get();
      if (!projection) continue;
      const panel = panelOf(projection, values.valueOf);
      const known = state.panels[panelKey(method)];
      if (known?.complete !== panel.complete || known.empty !== panel.empty) {
        dispatchEvent({ type: "panel", method, ...panel });
      }
    }
  }

  /** The country the customer typed in the selected method's form asks for that country's fields. */
  function syncCountry(): void {
    if (snapshot.effective.kind !== "method") return;
    const { method } = snapshot.effective;
    const countryId = projections.peek(method)?.get()?.dependsOnCountry;
    if (countryId !== undefined) projections.countryChanged(method, values.valueOf(countryId));
  }

  values.subscribe(() => {
    syncPanels();
    syncCountry();
    publish();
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

  async function collect(): Promise<CollectReply> {
    const { view, key, effective } = snapshot;
    if (!view) return NOT_READY;
    if (!key) {
      issue = "select";
      refreshSnapshot();
      publish();
      dependencies.announce(paymentMessage("payment.select.required"));
      return { errors: [{ code: "field_required" }] };
    }
    freezeFor(key);
    // A saved card's entries are neither shown nor validated; its security code goes with `secure_input.collect`.
    if (effective.kind !== "method") {
      return { selection: key, values: markSensitive({}), edited: [], saveRequested: false };
    }
    const { method } = effective;
    const store = projections.forMethod(method);
    const countryId = store.get()?.dependsOnCountry;
    if (countryId !== undefined) projections.countryChanged(method, values.valueOf(countryId));
    await store.settle();
    const projection = store.get();
    if (!projection?.complete) {
      settled();
      return NOT_READY;
    }
    const { fields } = projection;
    const entries = values.entries(fields);
    // A read-only element is not held to its rules; core still refuses what the method needs.
    const found = options.readOnly ? [] : values.validate(fields);
    if (found.length > 0) {
      dependencies.announce(paymentMessage("payment.errors.summary"));
      settled();
      return { errors: [...found] };
    }
    return {
      selection: key,
      values: markSensitive(entries),
      edited: values.edited(fields),
      saveRequested: snapshot.isSaveRequested,
    };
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
      options = withStrip(given, strip);
      values.setDefaults(next.defaultValues);
      relist();
    },
    setStrip(next) {
      strip = next;
      options = withStrip(given, strip);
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
    collect,
    collectCardParts({ selection }) {
      // SECURITY: the card or the code is released only for the selection the frame froze at `payment.collect`.
      // The input on screen must also be the frozen selection's: a list that arrived while frozen may have moved the effective selection to another row.
      if (!sameKey(state.frozen, selection) || !sameKey(snapshot.key, selection)) return NOT_READY;
      if (selection.kind === "saved")
        return dependencies.cardInputs.cvc.current?.collect() ?? NOT_READY;
      // Only a new card has inputs here; a redirect method has no card inputs to collect.
      return snapshot.effective.kind === "method" && snapshot.effective.method.kind === "card"
        ? (dependencies.cardInputs.card.current?.collect() ?? NOT_READY)
        : NOT_READY;
    },
    showErrors(errors) {
      const rendered =
        snapshot.effective.kind === "method"
          ? new Set(
              projections
                .peek(snapshot.effective.method)
                ?.get()
                ?.fields.map(({ id }) => id),
            )
          : new Set<string>();
      const named = errors.flatMap(({ field, code }) =>
        field === undefined ? [] : [{ field, code }],
      );
      values.setErrors(named.filter(({ field }) => rendered.has(field)));
      // An id no field of this frame renders: the generic error shows, and the form is asked for again.
      if (errors.some(({ field }) => field === undefined || !rendered.has(field))) {
        issue = errors.some(({ field }) => field === undefined) ? "select" : "summary";
        if (snapshot.effective.kind === "method")
          projections.forMethod(snapshot.effective.method).refresh();
        refreshSnapshot();
        publish();
      }
      if (errors.length > 0) dependencies.announce(paymentMessage("payment.errors.summary"));
    },
    settled,
    dispose() {
      isDisposed = true;
      clearTimeout(freezeTimer);
      views.dispose();
      projections.dispose();
      listeners.clear();
    },
  };
}

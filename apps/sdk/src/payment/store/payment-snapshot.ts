// What the payment frame's UI reads, derived from the lists, the options and the selection state; nothing here is stored
// apart from its inputs.
import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import {
  type ConsentView,
  consentView,
  type Effective,
  effectiveKey,
  effectiveSelection,
  isSaveRequested,
  orderedMethods,
  orderedSaved,
  type PaymentOptions,
  type PaymentView,
  type ViewMethod,
  type ViewSaved,
} from "../selection/selection-view.js";
import type { State } from "../selection/reducer.js";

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

interface SnapshotInputs extends Pick<PaymentSnapshot, "view" | "strip" | "state" | "issue"> {
  readonly merchantOptions: PaymentOptions;
  /** The options the lists derive from: the merchant's, narrowed for the wallet strip. */
  readonly listOptions: PaymentOptions;
}

export function derivePaymentSnapshot({
  view,
  merchantOptions,
  listOptions,
  strip,
  state,
  issue,
}: SnapshotInputs): PaymentSnapshot {
  const effective: Effective = view
    ? effectiveSelection(state, view, listOptions)
    : { kind: "none" };
  const consent: ConsentView = view
    ? consentView(effective, view, listOptions)
    : { consent: { kind: "none" }, isTermsShown: false };
  return {
    view,
    options: merchantOptions,
    strip,
    state,
    methods: view ? orderedMethods(view, listOptions) : [],
    saved: view ? orderedSaved(view, listOptions) : [],
    effective,
    key: effectiveKey(effective),
    consent,
    isSaveRequested: isSaveRequested(state, effective, consent),
    isFrozen: state.frozen !== undefined,
    issue,
  };
}

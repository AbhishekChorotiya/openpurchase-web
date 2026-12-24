// The payment frame's selection: a pure `(state, event) -> { state, effects }`. The frame owns the selection (doc 06);
// the engine keeps none. A switch over `event.type` with a `never` check, and no value that is written after an await.
// The effective selection (the default saved card, the first method) is derived in selection-view.ts and never stored here.
import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";

export interface MethodRef {
  readonly category: string;
  readonly type: string;
}

const sameMethod = (a: MethodRef, b: MethodRef): boolean =>
  a.category === b.category && a.type === b.type;

/** One name for a method in maps; JSON keeps two different pairs from ever sharing one. */
export const panelKey = (method: MethodRef): string =>
  JSON.stringify([method.category, method.type]);

type Intent =
  /** The customer has chosen nothing yet. */
  | { readonly tag: "auto" }
  | { readonly tag: "method"; readonly method: MethodRef }
  | { readonly tag: "saved"; readonly id: string }
  /** An accordion or list closed by the customer or by `collapse()`. */
  | { readonly tag: "none" };

/** What the lists allow: the shown, ordered methods and the ids of the saved cards that can be chosen. */
export interface Available {
  readonly methods: readonly MethodRef[];
  readonly saved: readonly string[];
}

export interface Panel {
  readonly complete: boolean;
  readonly empty: boolean;
}

export interface State {
  readonly intent: Intent;
  /** The method the customer last chose; "use a different payment method" returns to it. */
  readonly lastMethod: MethodRef | undefined;
  readonly available: Available;
  /** The selection the consent box was ticked for; a tick belongs to one key and never to the one that replaced it. */
  readonly tick: SelectionKey | undefined;
  /** The saved card's security code input, keyed by the saved id. */
  readonly cvc:
    { readonly id: string; readonly complete: boolean; readonly empty: boolean } | undefined;
  /** What each method form reported, by method; a method absent here has no settled projection. */
  readonly panels: Readonly<Record<string, Panel>>;
  readonly card: Panel;
  /** Set from `payment.collect` until the confirm settles: the frame answers only for this key and takes no edits. */
  readonly frozen: SelectionKey | undefined;
}

export type Event =
  | { readonly type: "list"; readonly available: Available }
  | { readonly type: "select.method"; readonly method: MethodRef }
  | { readonly type: "select.saved"; readonly id: string }
  | { readonly type: "collapse" }
  | { readonly type: "consent"; readonly key: SelectionKey; readonly isChecked: boolean }
  | {
      readonly type: "cvc";
      readonly id: string;
      readonly complete: boolean;
      readonly empty: boolean;
    }
  | {
      readonly type: "panel";
      readonly method: MethodRef;
      readonly complete: boolean;
      readonly empty: boolean;
    }
  | { readonly type: "card"; readonly complete: boolean; readonly empty: boolean }
  | { readonly type: "clear" }
  | { readonly type: "completed" }
  | { readonly type: "freeze"; readonly key: SelectionKey }
  | { readonly type: "thaw" };

export type Effect =
  /** Derive the public change and send it when it differs from the last one. */
  | { readonly type: "change" }
  /** Tell a screen reader: the selection changed, or the customer's pick is gone. */
  | { readonly type: "announce"; readonly what: "selected" | "unavailable" }
  /** Empty what the customer typed: the entries, the card, the security code. */
  | { readonly type: "clear" };

export interface Step {
  readonly state: State;
  readonly effects: readonly Effect[];
}

const EMPTY_PANEL: Panel = { complete: false, empty: true };

export const INITIAL_STATE: State = {
  intent: { tag: "auto" },
  lastMethod: undefined,
  available: { methods: [], saved: [] },
  tick: undefined,
  cvc: undefined,
  panels: {},
  card: EMPTY_PANEL,
  frozen: undefined,
};

const CHANGE: readonly Effect[] = [{ type: "change" }];
const SELECTED: readonly Effect[] = [{ type: "change" }, { type: "announce", what: "selected" }];

const hasMethod = (available: Available, method: MethodRef): boolean =>
  available.methods.some((own) => sameMethod(own, method));

/** The selection key a method or saved id stands for; a new card is the method `card`/`card`. */
export const selectionKeyOf = (method: MethodRef): SelectionKey => ({
  kind: "new",
  category: method.category,
  type: method.type,
});

export const sameKey = (a: SelectionKey | undefined, b: SelectionKey | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind === "saved") return b.kind === "saved" && a.id === b.id;
  return b.kind === "new" && a.category === b.category && a.type === b.type;
};

const isListed = (available: Available, key: SelectionKey): boolean =>
  key.kind === "saved"
    ? available.saved.includes(key.id)
    : hasMethod(available, { category: key.category, type: key.type });

function applyList(state: State, available: Available): Step {
  const { intent } = state;
  const isGone =
    (intent.tag === "method" && !hasMethod(available, intent.method)) ||
    (intent.tag === "saved" && !available.saved.includes(intent.id));
  const panels = Object.fromEntries(
    available.methods.flatMap((method) => {
      const panel = state.panels[panelKey(method)];
      return panel === undefined ? [] : [[panelKey(method), panel] as const];
    }),
  );
  const { lastMethod, cvc, tick } = state;
  return {
    state: {
      ...state,
      available,
      intent: isGone ? { tag: "auto" } : intent,
      lastMethod: lastMethod && hasMethod(available, lastMethod) ? lastMethod : undefined,
      cvc: cvc && available.saved.includes(cvc.id) ? cvc : undefined,
      tick: tick && isListed(available, tick) ? tick : undefined,
      panels,
    },
    effects: isGone ? [...CHANGE, { type: "announce", what: "unavailable" }] : CHANGE,
  };
}

function clearTyped(state: State): State {
  return {
    ...state,
    tick: undefined,
    cvc: undefined,
    card: EMPTY_PANEL,
    panels: Object.fromEntries(
      Object.entries(state.panels).map(([key, panel]) => [key, { ...panel, empty: true }]),
    ),
  };
}

/** What is changed on a switch: the tick and the security code belong to their own selection. */
function switchTo(state: State, intent: Intent, key: SelectionKey | undefined): State {
  return {
    ...state,
    intent,
    tick: sameKey(state.tick, key) ? state.tick : undefined,
    cvc: state.cvc && key?.kind === "saved" && state.cvc.id === key.id ? state.cvc : undefined,
  };
}

const none = (state: State): Step => ({ state, effects: [] });

function selectMethod(state: State, method: MethodRef): Step {
  if (!hasMethod(state.available, method)) return none(state);
  if (state.intent.tag === "method" && sameMethod(state.intent.method, method)) {
    return none(state);
  }
  return {
    state: {
      ...switchTo(state, { tag: "method", method }, selectionKeyOf(method)),
      lastMethod: method,
    },
    effects: SELECTED,
  };
}

function selectSaved(state: State, id: string): Step {
  if (!state.available.saved.includes(id)) return none(state);
  if (state.intent.tag === "saved" && state.intent.id === id) return none(state);
  return {
    state: switchTo(state, { tag: "saved", id }, { kind: "saved", id }),
    effects: SELECTED,
  };
}

export function reduce(state: State, event: Event): Step {
  // A frozen frame takes no edit: its answers are for the selection it froze.
  const isFrozen = state.frozen !== undefined;
  switch (event.type) {
    case "list":
      return applyList(state, event.available);
    case "select.method":
      return isFrozen ? none(state) : selectMethod(state, event.method);
    case "select.saved":
      return isFrozen ? none(state) : selectSaved(state, event.id);
    case "collapse":
      if (isFrozen || state.intent.tag === "none") return none(state);
      return { state: switchTo(state, { tag: "none" }, undefined), effects: CHANGE };
    case "consent":
      if (isFrozen) return none(state);
      return {
        state: { ...state, tick: event.isChecked ? event.key : undefined },
        effects: CHANGE,
      };
    case "cvc":
      // A late event from an input that is gone names an id the list no longer holds, or another row.
      if (isFrozen || !state.available.saved.includes(event.id)) return none(state);
      return {
        state: {
          ...state,
          cvc: { id: event.id, complete: event.complete, empty: event.empty },
        },
        effects: CHANGE,
      };
    case "panel":
      if (isFrozen || !hasMethod(state.available, event.method)) return none(state);
      return {
        state: {
          ...state,
          panels: {
            ...state.panels,
            [panelKey(event.method)]: { complete: event.complete, empty: event.empty },
          },
        },
        effects: CHANGE,
      };
    case "card":
      if (isFrozen) return none(state);
      return {
        state: { ...state, card: { complete: event.complete, empty: event.empty } },
        effects: CHANGE,
      };
    case "clear":
      if (isFrozen) return none(state);
      return { state: clearTyped(state), effects: [{ type: "clear" }, ...CHANGE] };
    // The payment succeeded: the entries clear (doc 09 §4), even while the confirm still holds the freeze.
    case "completed":
      return { state: clearTyped(state), effects: [{ type: "clear" }, ...CHANGE] };
    case "freeze":
      return { state: { ...state, frozen: event.key }, effects: CHANGE };
    case "thaw":
      if (!isFrozen) return none(state);
      return { state: { ...state, frozen: undefined }, effects: CHANGE };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

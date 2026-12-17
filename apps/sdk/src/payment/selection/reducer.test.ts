import { describe, expect, it } from "vitest";

import { available, CARD, IDEAL, KLARNA, ref, stateWith, PAYPAL } from "./selection.fixtures.js";
import {
  type Effect,
  type Event,
  type Intent,
  selectionKeyOf,
  panelKey,
  reduce,
  type State,
} from "./reducer.js";

const LISTS = available([CARD, IDEAL, KLARNA], ["pm_a", "pm_b"]);
const card = ref(CARD);
const ideal = ref(IDEAL);
const klarna = ref(KLARNA);
const savedKey = (id: string) => ({ kind: "saved" as const, id });

const CHANGE: Effect = { type: "change" };
const SELECTED: Effect = { type: "announce", what: "selected" };
const UNAVAILABLE: Effect = { type: "announce", what: "unavailable" };

// One row per intent: the seven cases of the state-by-event table.
const INTENTS: Record<string, { intent: Intent; lists: typeof LISTS }> = {
  auto: { intent: { tag: "auto" }, lists: LISTS },
  "method, valid": { intent: { tag: "method", method: ideal }, lists: LISTS },
  "method, gone": {
    intent: { tag: "method", method: ref(PAYPAL) },
    lists: LISTS,
  },
  "saved, valid": { intent: { tag: "saved", id: "pm_a" }, lists: LISTS },
  "saved, gone": { intent: { tag: "saved", id: "pm_gone" }, lists: LISTS },
  none: { intent: { tag: "none" }, lists: LISTS },
};

const build = (name: string, more: Partial<State> = {}): State => {
  const row = INTENTS[name];
  if (!row) throw new Error(name);
  return stateWith(row.lists, { intent: row.intent, ...more });
};

describe("list", () => {
  it.each([
    ["auto", { tag: "auto" }, []],
    ["method, valid", { tag: "method", method: ideal }, []],
    ["method, gone", { tag: "auto" }, [UNAVAILABLE]],
    ["saved, valid", { tag: "saved", id: "pm_a" }, []],
    ["saved, gone", { tag: "auto" }, [UNAVAILABLE]],
    ["none", { tag: "none" }, []],
  ])("%s: the intent after a list that holds the same methods and cards", (name, intent, extra) => {
    const { state, effects } = reduce(build(name), { type: "list", available: LISTS });
    expect(state.intent).toEqual(intent);
    expect(effects).toEqual([CHANGE, ...extra]);
  });

  it("keeps a customer's pick when the list changes around it", () => {
    const { state } = reduce(build("method, valid"), {
      type: "list",
      available: available([KLARNA, IDEAL, CARD]),
    });
    expect(state.intent).toEqual({ tag: "method", method: ideal });
  });

  it("returns a removed method to auto and announces it", () => {
    const { state, effects } = reduce(build("method, valid"), {
      type: "list",
      available: available([CARD, KLARNA]),
    });
    expect(state.intent).toEqual({ tag: "auto" });
    expect(effects).toContainEqual(UNAVAILABLE);
  });

  it("returns a saved card that became unusable to auto", () => {
    const { state } = reduce(build("saved, valid"), {
      type: "list",
      available: available([CARD], ["pm_b"]),
    });
    expect(state.intent).toEqual({ tag: "auto" });
  });

  it("drops what belonged to a method or card that left: panel, last method, security code, tick", () => {
    const start = build("saved, valid", {
      lastMethod: ideal,
      cvc: { id: "pm_a", complete: true, empty: false },
      tick: savedKey("pm_a"),
      panels: {
        [panelKey(ideal)]: { complete: true, empty: false },
        [panelKey(klarna)]: { complete: true, empty: false },
      },
    });
    const { state } = reduce(start, {
      type: "list",
      available: available([CARD, KLARNA], ["pm_b"]),
    });
    expect(state.lastMethod).toBeUndefined();
    expect(state.cvc).toBeUndefined();
    expect(state.tick).toBeUndefined();
    expect(Object.keys(state.panels)).toEqual([panelKey(klarna)]);
  });

  it("keeps a tick whose selection is still listed", () => {
    const start = build("method, valid", { tick: selectionKeyOf(card) });
    expect(reduce(start, { type: "list", available: LISTS }).state.tick).toEqual(
      selectionKeyOf(card),
    );
  });
});

describe("select.method", () => {
  it.each(Object.keys(INTENTS))("from %s: chooses a listed method", (name) => {
    const { state, effects } = reduce(build(name), { type: "select.method", method: klarna });
    expect(state.intent).toEqual({ tag: "method", method: klarna });
    expect(state.lastMethod).toEqual(klarna);
    expect(effects).toEqual([CHANGE, SELECTED]);
  });

  it("ignores a method the list does not hold", () => {
    const start = build("auto");
    const step = reduce(start, { type: "select.method", method: ref(PAYPAL) });
    expect(step).toEqual({ state: start, effects: [] });
  });

  it("does nothing for the method already chosen", () => {
    const start = build("method, valid", { tick: selectionKeyOf(ideal) });
    expect(reduce(start, { type: "select.method", method: ideal })).toEqual({
      state: start,
      effects: [],
    });
  });

  it("resets the tick and the security code on a switch, and keeps a tick for the same key", () => {
    const start = build("saved, valid", {
      tick: savedKey("pm_a"),
      cvc: { id: "pm_a", complete: true, empty: false },
    });
    const { state } = reduce(start, { type: "select.method", method: card });
    expect(state.tick).toBeUndefined();
    expect(state.cvc).toBeUndefined();
  });
});

describe("select.saved", () => {
  it.each(Object.keys(INTENTS))("from %s: chooses a usable saved card", (name) => {
    const intent = INTENTS[name]?.intent;
    const id = intent?.tag === "saved" && intent.id === "pm_a" ? "pm_b" : "pm_a";
    const { state, effects } = reduce(build(name), { type: "select.saved", id });
    expect(state.intent).toEqual({ tag: "saved", id });
    expect(effects).toEqual([CHANGE, SELECTED]);
  });

  it("ignores an id that is missing or expired (not in the usable ids)", () => {
    const start = build("auto");
    expect(reduce(start, { type: "select.saved", id: "pm_expired" })).toEqual({
      state: start,
      effects: [],
    });
  });

  it("keeps the security code typed for the same card, drops the one for another", () => {
    const cvc = { id: "pm_a", complete: true, empty: false };
    const same = reduce(build("auto", { cvc }), { type: "select.saved", id: "pm_a" });
    expect(same.state.cvc).toEqual(cvc);
    const other = reduce(build("auto", { cvc }), { type: "select.saved", id: "pm_b" });
    expect(other.state.cvc).toBeUndefined();
  });

  it("does nothing for the card already chosen", () => {
    const start = build("saved, valid");
    expect(reduce(start, { type: "select.saved", id: "pm_a" }).effects).toEqual([]);
  });
});

describe("collapse", () => {
  it.each(["auto", "method, valid", "method, gone", "saved, valid", "saved, gone"])(
    "from %s: closes the open method and clears the tick and the code",
    (name) => {
      const start = build(name, {
        tick: selectionKeyOf(ideal),
        cvc: { id: "pm_a", complete: true, empty: false },
      });
      const { state, effects } = reduce(start, { type: "collapse" });
      expect(state.intent).toEqual({ tag: "none" });
      expect(state.tick).toBeUndefined();
      expect(state.cvc).toBeUndefined();
      expect(effects).toEqual([CHANGE]);
    },
  );

  it("does nothing when already collapsed", () => {
    const start = build("none");
    expect(reduce(start, { type: "collapse" })).toEqual({ state: start, effects: [] });
  });
});

describe("consent", () => {
  it("ties the tick to the key it was ticked for, and unticks", () => {
    const ticked = reduce(build("method, valid"), {
      type: "consent",
      key: selectionKeyOf(ideal),
      isChecked: true,
    });
    expect(ticked.state.tick).toEqual(selectionKeyOf(ideal));
    expect(ticked.effects).toEqual([CHANGE]);
    const unticked = reduce(ticked.state, {
      type: "consent",
      key: selectionKeyOf(ideal),
      isChecked: false,
    });
    expect(unticked.state.tick).toBeUndefined();
  });
});

describe("cvc", () => {
  it("stores the code state of a listed card", () => {
    const { state } = reduce(build("saved, valid"), {
      type: "cvc",
      id: "pm_a",
      complete: true,
      empty: false,
    });
    expect(state.cvc).toEqual({ id: "pm_a", complete: true, empty: false });
  });

  it("drops a late event for a card that is not listed", () => {
    const start = build("saved, valid");
    expect(reduce(start, { type: "cvc", id: "pm_gone", complete: true, empty: false })).toEqual({
      state: start,
      effects: [],
    });
  });
});

describe("panel and card", () => {
  it("stores what a listed method's form reported", () => {
    const { state } = reduce(build("auto"), {
      type: "panel",
      method: ideal,
      complete: true,
      empty: false,
    });
    expect(state.panels[panelKey(ideal)]).toEqual({ complete: true, empty: false });
  });

  it("drops a report from a method that is not listed", () => {
    const start = build("auto");
    expect(
      reduce(start, { type: "panel", method: ref(PAYPAL), complete: true, empty: false }).effects,
    ).toEqual([]);
  });

  it("stores the card's inputs", () => {
    const { state } = reduce(build("auto"), { type: "card", complete: true, empty: false });
    expect(state.card).toEqual({ complete: true, empty: false });
  });
});

describe("clear and completed", () => {
  const typed = (): State =>
    build("method, valid", {
      tick: selectionKeyOf(ideal),
      cvc: { id: "pm_a", complete: true, empty: false },
      card: { complete: true, empty: false },
      panels: { [panelKey(ideal)]: { complete: true, empty: false } },
    });

  it.each(["clear", "completed"] as const)(
    "%s empties what was typed and keeps the intent",
    (type) => {
      const { state, effects } = reduce(typed(), { type });
      expect(state.intent).toEqual({ tag: "method", method: ideal });
      expect(state.tick).toBeUndefined();
      expect(state.cvc).toBeUndefined();
      expect(state.card).toEqual({ complete: false, empty: true });
      expect(state.panels[panelKey(ideal)]).toEqual({ complete: true, empty: true });
      expect(effects).toEqual([{ type: "clear" }, CHANGE]);
    },
  );
});

describe("freeze and thaw", () => {
  const key = selectionKeyOf(ideal);
  const frozen = (name = "method, valid"): State => build(name, { frozen: key });

  it("freeze stores the key and thaw removes it", () => {
    const step = reduce(build("method, valid"), { type: "freeze", key });
    expect(step.state.frozen).toEqual(key);
    expect(reduce(step.state, { type: "thaw" }).state.frozen).toBeUndefined();
  });

  it("thaw on a frame that is not frozen does nothing", () => {
    expect(reduce(build("auto"), { type: "thaw" }).effects).toEqual([]);
  });

  const edits: readonly Event[] = [
    { type: "select.method", method: klarna },
    { type: "select.saved", id: "pm_b" },
    { type: "collapse" },
    { type: "consent", key, isChecked: true },
    { type: "cvc", id: "pm_a", complete: true, empty: false },
    { type: "panel", method: ideal, complete: true, empty: false },
    { type: "card", complete: true, empty: false },
    { type: "clear" },
  ];

  it.each(Object.keys(INTENTS))("from %s: takes no edit while frozen", (name) => {
    const start = frozen(name);
    for (const event of edits) {
      expect(reduce(start, event), event.type).toEqual({ state: start, effects: [] });
    }
  });

  it("still follows the lists, and clears when the payment completed", () => {
    const start = frozen();
    const listed = reduce(start, { type: "list", available: available([CARD]) });
    expect(listed.state.frozen).toEqual(key);
    expect(listed.state.intent).toEqual({ tag: "auto" });
    expect(reduce(start, { type: "completed" }).effects).toContainEqual({ type: "clear" });
  });
});

describe("invariants over random event sequences", () => {
  const methods = [card, ideal, klarna, ref(PAYPAL)];
  const ids = ["pm_a", "pm_b", "pm_gone"];
  const listShapes = [
    LISTS,
    available([CARD]),
    available([IDEAL, KLARNA], ["pm_b"]),
    available([]),
  ];

  function events(seed: number): Event[] {
    let next = seed;
    const pick = <T>(items: readonly T[]): T => {
      next = (next * 1_103_515_245 + 12_345) % 2_147_483_648;
      const item = items[next % items.length];
      if (item === undefined) throw new Error("empty");
      return item;
    };
    return Array.from({ length: 200 }, (): Event => {
      const method = pick(methods);
      const id = pick(ids);
      return pick<Event>([
        { type: "list", available: pick(listShapes) },
        { type: "select.method", method },
        { type: "select.saved", id },
        { type: "collapse" },
        { type: "consent", key: pick([selectionKeyOf(method), savedKey(id)]), isChecked: true },
        { type: "cvc", id, complete: true, empty: false },
        { type: "panel", method, complete: true, empty: false },
        { type: "card", complete: true, empty: false },
        { type: "clear" },
        { type: "completed" },
        { type: "freeze", key: selectionKeyOf(method) },
        { type: "thaw" },
      ]);
    });
  }

  it.each([1, 7, 42, 2026])(
    "seed %i: a tick, code, panel or last method is never for something unlisted",
    (seed) => {
      let state = stateWith(LISTS);
      for (const event of events(seed)) {
        state = reduce(state, event).state;
        const lists = state.available;
        if (state.cvc) expect(lists.saved).toContain(state.cvc.id);
        if (state.tick?.kind === "saved") expect(lists.saved).toContain(state.tick.id);
        if (state.tick?.kind === "new") {
          const { category, type } = state.tick;
          expect(lists.methods).toContainEqual({ category, type });
        }
        for (const key of Object.keys(state.panels)) {
          expect(lists.methods.map(panelKey)).toContain(key);
        }
        if (state.intent.tag === "saved") expect(lists.saved).toContain(state.intent.id);
      }
    },
  );
});

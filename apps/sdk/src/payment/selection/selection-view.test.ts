import { describe, expect, it } from "vitest";

import {
  availableFor,
  changeEvent,
  consentView,
  differentMethod,
  effectiveSelection,
  isCollapsible,
  isSaveRequested,
  effectiveKey,
  orderedMethods,
  orderedSaved,
  withStrip,
} from "./selection-view.js";
import {
  available,
  CARD,
  IDEAL,
  KLARNA,
  PAYPAL,
  ref,
  SAVED_DEFAULT,
  SAVED_EXPIRED,
  SAVED_NEWER,
  SAVED_OTHER,
  saved,
  stateWith,
  view,
} from "./selection.fixtures.js";
import { selectionKeyOf, panelKey, reduce, type State } from "./reducer.js";

const types = (list: readonly { type: string }[]) => list.map(({ type }) => type);
const base = stateWith(available([CARD, IDEAL, KLARNA]));

describe("orderedMethods", () => {
  const all = view({ methods: [IDEAL, KLARNA, CARD, PAYPAL] });

  it("puts the card first when the merchant gave no order, and keeps the list's order after it", () => {
    expect(types(orderedMethods(all, {}))).toEqual(["card", "ideal", "klarna", "paypal"]);
  });

  it("follows `order`, with unlisted types after in list order, and ignores unknown types", () => {
    expect(types(orderedMethods(all, { order: ["paypal", "nothing", "ideal"] }))).toEqual([
      "paypal",
      "ideal",
      "klarna",
      "card",
    ]);
  });

  it("applies include, then exclude, together with order", () => {
    expect(types(orderedMethods(all, { include: ["card", "ideal", "paypal"] }))).toEqual([
      "card",
      "ideal",
      "paypal",
    ]);
    expect(types(orderedMethods(all, { exclude: ["card"] }))).toEqual([
      "ideal",
      "klarna",
      "paypal",
    ]);
    expect(
      types(
        orderedMethods(all, { include: ["card", "ideal"], exclude: ["ideal"], order: ["ideal"] }),
      ),
    ).toEqual(["card"]);
  });

  it("keeps two methods with the same type in different categories apart", () => {
    const twin = { ...IDEAL, category: "bank_transfer" };
    expect(orderedMethods(view({ methods: [IDEAL, twin] }), {})).toHaveLength(2);
  });
});

describe("saved cards", () => {
  const withSaved = view({ saved: [SAVED_OTHER, SAVED_EXPIRED, SAVED_NEWER, SAVED_DEFAULT] });

  it("orders the default first, then the most recently used, expired included", () => {
    expect(orderedSaved(withSaved, {}).map(({ id }) => id)).toEqual([
      "pm_default",
      "pm_newer",
      "pm_other",
      "pm_expired",
    ]);
  });

  it("shows none when the merchant hides them", () => {
    expect(orderedSaved(withSaved, { savedPaymentMethods: "hide" })).toEqual([]);
  });

  it("lists only usable ids for the reducer: an expired card cannot be chosen", () => {
    expect(availableFor(withSaved, {}).saved).toEqual(["pm_default", "pm_newer", "pm_other"]);
  });
});

describe("effectiveSelection", () => {
  const withSaved = view({ saved: [SAVED_OTHER, SAVED_DEFAULT, SAVED_EXPIRED] });
  const pick = (state: State, v = withSaved, options = {}) =>
    effectiveKey(effectiveSelection(state, v, options));

  it("auto: the default saved card, else the first usable one, never an expired one", () => {
    expect(pick(base)).toEqual({ kind: "saved", id: "pm_default" });
    expect(pick(base, view({ saved: [SAVED_EXPIRED, SAVED_OTHER] }))).toEqual({
      kind: "saved",
      id: "pm_other",
    });
  });

  it("auto: the first method when there is no usable saved card or they are hidden", () => {
    expect(pick(base, view({ saved: [SAVED_EXPIRED] }))).toEqual(selectionKeyOf(ref(CARD)));
    expect(pick(base, withSaved, { savedPaymentMethods: "hide" })).toEqual(
      selectionKeyOf(ref(CARD)),
    );
  });

  it("auto: nothing when there is nothing to pay with", () => {
    expect(effectiveSelection(base, view({ methods: [] }), {})).toEqual({ kind: "none" });
  });

  it("a valid pick wins over the default", () => {
    const state = { ...base, intent: { tag: "method" as const, method: ref(IDEAL) } };
    expect(pick(state)).toEqual(selectionKeyOf(ref(IDEAL)));
    expect(pick({ ...base, intent: { tag: "saved", id: "pm_other" } })).toEqual({
      kind: "saved",
      id: "pm_other",
    });
  });

  it("a method or card that is not in the lists becomes auto, an expired one too", () => {
    expect(pick({ ...base, intent: { tag: "method", method: ref(PAYPAL) } })).toEqual({
      kind: "saved",
      id: "pm_default",
    });
    expect(pick({ ...base, intent: { tag: "saved", id: "pm_expired" } })).toEqual({
      kind: "saved",
      id: "pm_default",
    });
  });

  it("none stays none", () => {
    expect(effectiveSelection({ ...base, intent: { tag: "none" } }, withSaved, {})).toEqual({
      kind: "none",
    });
  });

  it("differentMethod: the last method chosen, else the first", () => {
    expect(differentMethod(base, withSaved, {})).toEqual(ref(CARD));
    expect(differentMethod({ ...base, lastMethod: ref(KLARNA) }, withSaved, {})).toEqual(
      ref(KLARNA),
    );
  });
});

describe("consentView", () => {
  const card = effectiveSelection(base, view(), {});
  const klarna = { kind: "method" as const, method: KLARNA };
  const savedCard = { kind: "saved" as const, saved: SAVED_OTHER };

  it.each([
    ["a new card, not a guest", view(), card, "save"],
    ["a new card, guest", view({ isGuest: true }), card, "none"],
    [
      "a new card where saving is unsupported",
      view({ methods: [{ ...CARD, saveSupport: "no" }] }),
      { kind: "method" as const, method: { ...CARD, saveSupport: "no" as const } },
      "none",
    ],
    ["a saved card", view(), savedCard, "none"],
    ["a mandate on a new card", view({ hasMandate: true }), card, "mandate"],
    ["a mandate on a saved card", view({ hasMandate: true }), savedCard, "mandate"],
    ["a redirect method", view(), klarna, "none"],
    ["a redirect method on a mandate payment", view({ hasMandate: true }), klarna, "none"],
    ["nothing selected", view(), { kind: "none" as const }, "none"],
  ])("%s: %s", (name, v, effective, kind) => {
    expect(consentView(effective, v, {}).consent.kind).toBe(kind);
  });

  it("saveConsent hidden removes the checkbox and never overrides a mandate", () => {
    expect(consentView(card, view(), { saveConsent: "hidden" }).consent.kind).toBe("none");
    expect(
      consentView(card, view({ hasMandate: true }), { saveConsent: "hidden" }).consent.kind,
    ).toBe("mandate");
  });

  it("shows the terms for a mandate unless the merchant displays them", () => {
    const mandate = view({ hasMandate: true });
    expect(consentView(card, mandate, {}).isTermsShown).toBe(true);
    expect(consentView(card, mandate, { terms: "merchant-displayed" })).toEqual({
      consent: { kind: "mandate" },
      isTermsShown: false,
    });
    expect(consentView(card, view(), {}).isTermsShown).toBe(false);
  });

  it("a tick counts only for its own selection and only while a checkbox is shown", () => {
    const ticked: State = { ...base, tick: selectionKeyOf(ref(CARD)) };
    const shown = consentView(card, view(), {});
    expect(isSaveRequested(ticked, card, shown)).toBe(true);
    expect(isSaveRequested({ ...ticked, tick: selectionKeyOf(ref(IDEAL)) }, card, shown)).toBe(
      false,
    );
    expect(
      isSaveRequested(ticked, card, consentView(card, view(), { saveConsent: "hidden" })),
    ).toBe(false);
    expect(isSaveRequested(ticked, card, consentView(card, view({ isGuest: true }), {}))).toBe(
      false,
    );
  });
});

describe("changeEvent", () => {
  const savedView = view({ saved: [SAVED_DEFAULT, saved("pm_free")] });
  const lists = availableFor(savedView, {});
  const start = stateWith(lists);
  const change = (state: State, error?: Parameters<typeof changeEvent>[0]["error"]) =>
    changeEvent({
      state,
      effective: effectiveSelection(state, savedView, {}),
      view: savedView,
      options: {},
      error,
    });

  it("nothing selected: not complete, empty, no selection", () => {
    const state = { ...start, intent: { tag: "none" as const } };
    expect(change(state)).toEqual({
      complete: false,
      empty: true,
      selected: null,
      saveRequested: false,
    });
  });

  it("a saved card that needs its code is complete only when the code is", () => {
    expect(change(start)).toEqual({
      complete: false,
      empty: true,
      selected: { type: "card", savedPaymentMethodId: "pm_default" },
      saveRequested: false,
    });
    const typed = { ...start, cvc: { id: "pm_default", complete: true, empty: false } };
    expect(change(typed)).toMatchObject({ complete: true, empty: false });
    const other = { ...start, cvc: { id: "pm_free", complete: true, empty: false } };
    expect(change(other)).toMatchObject({ complete: false, empty: true });
  });

  it("a saved card without a code requirement is complete and empty", () => {
    const state = { ...start, intent: { tag: "saved" as const, id: "pm_free" } };
    expect(change(state)).toMatchObject({ complete: true, empty: true });
  });

  it("a method is not complete until its projection has settled and its form reported", () => {
    const state = { ...start, intent: { tag: "method" as const, method: ref(IDEAL) } };
    expect(change(state)).toEqual({
      complete: false,
      empty: true,
      selected: { type: "ideal" },
      saveRequested: false,
    });
    const settled = reduce(state, {
      type: "panel",
      method: ref(IDEAL),
      complete: true,
      empty: true,
    }).state;
    expect(change(settled)).toMatchObject({ complete: true, empty: true });
    const typed = reduce(settled, {
      type: "panel",
      method: ref(IDEAL),
      complete: true,
      empty: false,
    }).state;
    expect(change(typed).empty).toBe(false);
  });

  it("the card method needs its panel and its card inputs", () => {
    const state: State = {
      ...start,
      intent: { tag: "method", method: ref(CARD) },
      panels: { [panelKey(ref(CARD))]: { complete: true, empty: true } },
    };
    expect(change(state)).toMatchObject({ complete: false, empty: true });
    expect(change({ ...state, card: { complete: true, empty: false } })).toMatchObject({
      complete: true,
      empty: false,
    });
  });

  it("carries the saveRequested tick and the first error, and never a value", () => {
    const state: State = {
      ...start,
      intent: { tag: "method", method: ref(CARD) },
      tick: selectionKeyOf(ref(CARD)),
    };
    const error = { code: "field_required" as const, field: "billing.email", message: "Required" };
    const result = change(state, error);
    expect(result.saveRequested).toBe(true);
    expect(result.error).toEqual(error);
    expect(Object.keys(result).sort()).toEqual([
      "complete",
      "empty",
      "error",
      "saveRequested",
      "selected",
    ]);
  });
});

describe("isCollapsible", () => {
  it.each([
    ["tabs", false],
    ["accordion", true],
    ["list", true],
    [undefined, true],
  ] as const)("%s: %s", (layout, isExpectedCollapsible) => {
    expect(isCollapsible(layout)).toBe(isExpectedCollapsible);
  });
});

describe("withStrip", () => {
  it("excludes the PayPal row while the strip is loading with PayPal expected or shows PayPal", () => {
    expect(withStrip({}, { state: "pending", wallets: ["paypal"] }).exclude).toEqual(["paypal"]);
    expect(
      withStrip({ exclude: ["ideal"] }, { state: "shown", wallets: ["paypal"] }).exclude,
    ).toEqual(["ideal", "paypal"]);
  });

  it("keeps the row when the strip answered without PayPal or there is no strip", () => {
    const options = { exclude: ["ideal"] };
    expect(withStrip(options, { state: "shown", wallets: ["google_pay"] })).toBe(options);
    expect(withStrip(options, { state: "pending", wallets: ["google_pay"] })).toBe(options);
    expect(withStrip(options, { state: "none" })).toBe(options);
    expect(withStrip(options, undefined)).toBe(options);
  });
});

import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enrichProjection } from "../../shared/form-render/enrich.js";
import { COUNTRY, field, projection, reply } from "../../shared/form-render/projection.fixtures.js";
import type { ProjectReply } from "../../shared/form-render/projection.js";
import type { PaymentChange, PaymentView } from "../selection/selection-view.js";
import {
  CARD,
  IDEAL,
  KLARNA,
  PAYPAL,
  ref,
  SAVED_DEFAULT,
  SAVED_OTHER,
  view as makeView,
} from "../selection/selection.fixtures.js";
import { createPaymentStore } from "./payment-store.js";

const EMAIL = field("billing.email", { kind: "email", label: "Email" });
const NAME = field("billing.first_name", { kind: "name", label: "First name" });

interface ProjectCall {
  category: string;
  type: string;
  country: string | undefined;
  signal: AbortSignal;
  resolve: (value: ProjectReply) => void;
  reject: (reason: unknown) => void;
}

// How long a frozen frame waits for `payment.settled` before it thaws by itself.
const FREEZE_SAFETY_MS = 150_000;

type PaymentStoreDependencies = Parameters<typeof createPaymentStore>[0];

function setup(initial: PaymentView = makeView(), enrich?: PaymentStoreDependencies["enrich"]) {
  const projectCalls: ProjectCall[] = [];
  const viewCalls: ((value: PaymentView) => void)[] = [];
  const changes: PaymentChange[] = [];
  const announced: string[] = [];
  const report = vi.fn();
  const cardCollect = vi.fn(() => ({ fieldErrors: [] }));
  const cvcCollect = vi.fn(() => ({ parts: markSensitive({}) }));
  const clearCard = vi.fn();
  const clearCvc = vi.fn();
  const viewSignals: AbortSignal[] = [];
  const locale = { tag: "en" };
  const dependencies: PaymentStoreDependencies = {
    requestView: (signal) => {
      viewSignals.push(signal);
      return new Promise((resolve) => {
        viewCalls.push(resolve);
      });
    },
    requestProject: (payload, signal) =>
      new Promise((resolve, reject) => {
        const { category, type } = payload;
        const country = payload.country && revealSensitive(payload.country);
        projectCalls.push({ category, type, country, signal, resolve, reject });
      }),
    enrich:
      enrich ??
      ((answer) =>
        Promise.resolve(
          projection(answer.schema.fields, {}, { complete: answer.schema.complete }),
        )),
    locale: () => locale.tag,
    report,
    announce: (text) => announced.push(text),
    emitChange: (change) => changes.push(change),
    cardInputs: {
      card: {
        current: { collect: cardCollect, clear: clearCard, focus: vi.fn() },
      },
      cvc: {
        current: { collect: cvcCollect, clear: clearCvc, focus: vi.fn() },
      },
    },
  };
  const model = createPaymentStore(dependencies);
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const loadView = async (value = initial): Promise<void> => {
    model.refresh();
    viewCalls.at(-1)?.(value);
    await settle();
  };
  const answerProject = async (fields = [EMAIL], isComplete = true): Promise<void> => {
    projectCalls.at(-1)?.resolve(reply(fields, {}, { complete: isComplete }));
    await settle();
  };
  return {
    model,
    projectCalls,
    viewCalls,
    viewSignals,
    locale,
    changes,
    announced,
    report,
    cardCollect,
    cvcCollect,
    clearCard,
    clearCvc,
    settle,
    loadView,
    answerProject,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the view", () => {
  it("shows nothing until the view arrives, then derives the selection from it", async () => {
    const { model, loadView, changes } = setup();
    expect(model.getSnapshot().effective).toEqual({ kind: "none" });
    expect(changes).toEqual([]);
    await loadView(makeView({ saved: [SAVED_OTHER, SAVED_DEFAULT] }));
    expect(model.getSnapshot().key).toEqual({ kind: "saved", id: "pm_default" });
    expect(changes.at(-1)).toMatchObject({
      selected: { type: "card", savedPaymentMethodId: "pm_default" },
    });
  });

  it("asks for a projection only for a selected method, once", async () => {
    const { model, loadView, projectCalls } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT] }));
    expect(projectCalls).toHaveLength(0);
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    expect(projectCalls.map(({ type }) => type)).toEqual(["ideal"]);
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    expect(projectCalls.map(({ type }) => type)).toEqual(["ideal", "klarna"]);
  });

  it("a list that removes the picked method returns to auto and announces it", async () => {
    const { model, loadView, announced } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await loadView(makeView({ methods: [CARD, KLARNA] }));
    expect(model.getSnapshot().state.intent).toEqual({ tag: "auto" });
    expect(announced.at(-1)).toBe("Select a payment method");
  });

  it("respects the merchant's options", async () => {
    const { model, loadView } = setup();
    await loadView();
    model.setOptions({ exclude: ["card"], order: ["klarna"] });
    expect(model.getSnapshot().methods.map(({ type }) => type)).toEqual(["klarna", "ideal"]);
    expect(model.getSnapshot().key).toEqual({ kind: "new", category: "pay_later", type: "klarna" });
  });
});

describe("a method's form", () => {
  it("is not complete until its projection settled and its entries are valid", async () => {
    const { model, loadView, answerProject, changes } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    expect(changes.at(-1)).toMatchObject({ complete: false, selected: { type: "ideal" } });
    await answerProject([EMAIL]);
    expect(changes.at(-1)).toMatchObject({ complete: false, empty: true });
    model.values.edit(EMAIL, "a@b.co");
    expect(changes.at(-1)).toMatchObject({ complete: true, empty: false });
  });

  it("a method with no fields is complete once its projection arrived, and not before", async () => {
    const { model, loadView, answerProject, changes } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([], false);
    expect(model.getSnapshot().state.panels).not.toEqual({});
    expect(changes.at(-1)).toMatchObject({ complete: false });
    vi.advanceTimersByTime(2000);
    await answerProject([], true);
    expect(changes.at(-1)).toMatchObject({ complete: true, empty: true });
  });

  it("keeps one draft for an id two methods share", async () => {
    const { model, loadView, answerProject } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    model.values.edit(EMAIL, "a@b.co");
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    await answerProject([EMAIL, NAME]);
    expect(model.values.valueOf("billing.email")).toBe("a@b.co");
  });

  it("seeds a merchant default into a field the customer has not edited", async () => {
    const { model, loadView, answerProject } = setup();
    await loadView();
    model.setOptions({ defaultValues: { "billing.email": "ada@example.com" } });
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    expect(model.values.valueOf("billing.email")).toBe("ada@example.com");
  });
});

describe("state lists follow their own country", () => {
  const address = (scope: "billing" | "shipping") => {
    const group = scope === "shipping" ? ("shipping_address" as const) : ("address" as const);
    return {
      country: field(`${scope}.address.country`, {
        kind: "country",
        group,
        options: [{ value: "US" }, { value: "CA" }, { value: "DE" }],
      }),
      state: field(`${scope}.address.state`, { kind: "state", group }),
    };
  };
  const billing = address("billing");
  const shipping = address("shipping");

  /** An open method form over the real enrichment; `claimed` is what an address element renders instead. */
  async function openForm(claimed: "billing" | "none" = "none") {
    const harness = setup(makeView(), enrichProjection);
    const fields = [
      ...(claimed === "billing" ? [] : [billing.country, billing.state]),
      shipping.country,
      shipping.state,
    ];
    const answer = async (
      method = IDEAL,
      defaults: Record<string, string> = {},
      shown = fields,
    ): Promise<void> => {
      const answered = reply(shown, defaults);
      harness.projectCalls
        .at(-1)
        // The engine names the billing country field even where another element renders it.
        ?.resolve({
          ...answered,
          schema: { ...answered.schema, dependsOnCountry: billing.country.id },
        });
      await harness.model.projectionOf(ref(method)).settle();
    };
    await harness.loadView();
    harness.model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answer();
    const choose = async (
      control: typeof billing.country,
      country: string,
      method = IDEAL,
    ): Promise<void> => {
      const before = harness.projectCalls.length;
      harness.model.values.edit(control, country);
      await vi.advanceTimersByTimeAsync(200);
      if (harness.projectCalls.length > before) await answer(method);
    };
    const sizeOf = (id: string, method = IDEAL): number | undefined =>
      harness.model
        .projectionOf(ref(method))
        .get()
        ?.fields.find((entry) => entry.id === id)?.options?.length;
    /** The billing countries the open method asked with; the card is asked for too, before the method is picked. */
    const asked = (): (string | undefined)[] =>
      harness.projectCalls.filter(({ type }) => type === IDEAL.type).map(({ country }) => country);
    return { ...harness, answer, choose, sizeOf, asked };
  }

  it("asks again when either country changes, and lists each state by its own", async () => {
    const { choose, sizeOf, asked } = await openForm();
    await choose(billing.country, "US");
    expect([sizeOf(billing.state.id), sizeOf(shipping.state.id)]).toEqual([56, undefined]);
    await choose(shipping.country, "CA");
    expect([sizeOf(billing.state.id), sizeOf(shipping.state.id)]).toEqual([56, 13]);
    expect(asked()).toEqual([undefined, "US", "US"]);
    await choose(billing.country, "CA");
    await choose(shipping.country, "US");
    expect([sizeOf(billing.state.id), sizeOf(shipping.state.id)]).toEqual([13, 56]);
    await choose(shipping.country, "DE");
    expect([sizeOf(billing.state.id), sizeOf(shipping.state.id)]).toEqual([13, undefined]);
    expect(asked()).toHaveLength(6);
  });

  it("lists the shipping states with the billing address in an address element", async () => {
    const { choose, sizeOf, asked } = await openForm("billing");
    await choose(shipping.country, "CA");
    expect(sizeOf(shipping.state.id)).toBe(13);
    await choose(shipping.country, "DE");
    expect(sizeOf(shipping.state.id)).toBeUndefined();
    expect(asked()).toEqual([undefined, undefined, undefined]);
  });

  it("drops a chosen shipping state the new country lacks, and asks only once per change", async () => {
    const { model, choose, asked, settle } = await openForm("billing");
    await choose(shipping.country, "CA");
    model.values.edit({ ...shipping.state, options: [{ value: "ON" }] }, "ON");
    model.values.edit(billing.state, "typing");
    await vi.advanceTimersByTimeAsync(200);
    expect(asked()).toHaveLength(2);
    await choose(shipping.country, "US");
    await settle();
    expect(model.values.valueOf(shipping.state.id)).toBe("");
  });

  it("holds the countries and the chosen state for a method picked after them, and before", async () => {
    const { model, choose, answer, sizeOf, projectCalls } = await openForm();
    await choose(billing.country, "CA");
    await choose(shipping.country, "CA");
    model.values.edit({ ...shipping.state, options: [{ value: "ON" }] }, "ON");
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    expect(projectCalls.at(-1)).toMatchObject({ type: KLARNA.type, country: "CA" });
    // A default shipping country that is not the chosen one.
    await answer(KLARNA, { [shipping.country.id]: "US" });
    expect(model.values.valueOf(shipping.state.id)).toBe("ON");
    expect([sizeOf(billing.state.id, KLARNA), sizeOf(shipping.state.id, KLARNA)]).toEqual([13, 13]);

    await choose(shipping.country, "US", KLARNA);
    model.values.edit({ ...shipping.state, options: [{ value: "NY" }] }, "NY");
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await vi.advanceTimersByTimeAsync(200);
    expect(projectCalls.at(-1)).toMatchObject({ type: IDEAL.type, country: "CA" });
    await answer();
    expect(sizeOf(shipping.state.id)).toBe(56);
    expect(model.values.valueOf(shipping.state.id)).toBe("NY");
  });

  it("still follows the billing country after a method that depends on it without showing it", async () => {
    const { model, choose, answer, projectCalls } = await openForm();
    await choose(billing.country, "US");
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    // A prefilled country, hidden under this method.
    await answer(KLARNA, {}, [shipping.country, shipping.state]);
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await choose(billing.country, "CA");
    expect(projectCalls.at(-1)).toMatchObject({ type: IDEAL.type, country: "CA" });
  });

  it("collects a typed shipping state as the code of the list, at once after the country", async () => {
    const { model, answer } = await openForm("billing");
    model.values.edit(shipping.state, "ontario", true);
    model.values.edit(shipping.country, "CA");
    const pending = model.collect();
    await vi.advanceTimersByTimeAsync(0);
    await answer();
    const result = await pending;
    expect("values" in result && revealSensitive(result.values)).toEqual({
      "shipping.address.country": "CA",
      "shipping.address.state": "ON",
    });
  });
});

describe("payment.collect", () => {
  async function ready() {
    const harness = setup();
    await harness.loadView();
    harness.model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await harness.answerProject([EMAIL]);
    return harness;
  }

  it("answers the selection key, the entries of the selected form and the ids the customer changed", async () => {
    const { model, settle } = await ready();
    model.values.edit(EMAIL, "a@b.co");
    const pending = model.collect();
    await settle();
    const answer = await pending;
    if (!("selection" in answer)) throw new Error("not an answer");
    expect(answer.selection).toEqual({ kind: "new", category: "bank_redirect", type: "ideal" });
    expect(revealSensitive(answer.values)).toEqual({ "billing.email": "a@b.co" });
    expect(answer.edited).toEqual(["billing.email"]);
    expect(answer.saveRequested).toBe(false);
  });

  it("freezes the frame: no edit changes the selection until it settles", async () => {
    const { model, settle } = await ready();
    model.values.edit(EMAIL, "a@b.co");
    const pending = model.collect();
    await settle();
    await pending;
    expect(model.getSnapshot().isFrozen).toBe(true);
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    expect(model.getSnapshot().key).toMatchObject({ type: "ideal" });
    model.settled();
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    expect(model.getSnapshot().key).toMatchObject({ type: "klarna" });
  });

  it("thaws itself after the safety time when no confirm reports", async () => {
    const { model, settle } = await ready();
    model.values.edit(EMAIL, "a@b.co");
    const pending = model.collect();
    await settle();
    await pending;
    await vi.advanceTimersByTimeAsync(FREEZE_SAFETY_MS - 1);
    expect(model.getSnapshot().isFrozen).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(model.getSnapshot().isFrozen).toBe(false);
  });

  it("reports what is invalid, shows it, and thaws so the customer can fix it", async () => {
    const { model, settle, announced, changes } = await ready();
    const pending = model.collect();
    await settle();
    expect(await pending).toEqual({
      errors: [{ field: "billing.email", code: "field_required", rule: "required" }],
    });
    expect(model.values.errorOf("billing.email")).toBe("field_required");
    expect(model.getSnapshot().isFrozen).toBe(false);
    expect(announced.at(-1)).toBe("Some payment details need attention.");
    expect(changes.at(-1)?.error).toEqual({
      code: "field_required",
      field: "billing.email",
      message: "Required",
    });
    model.values.edit(EMAIL, "a@b.co");
    expect(model.values.errorOf("billing.email")).toBeUndefined();
  });

  it("answers notReady while the projection is not complete, and thaws", async () => {
    const { model, loadView, answerProject, settle } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL], false);
    const pending = model.collect();
    await settle();
    expect(await pending).toEqual({ notReady: true });
    expect(model.getSnapshot().isFrozen).toBe(false);
  });

  it("waits for a projection in flight, but at most 3 s", async () => {
    const { model, loadView } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    let collected: unknown;
    void model.collect().then((value) => {
      collected = value;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(collected).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(collected).toEqual({ notReady: true });
  });

  it("carries the tick only while the consent shown is a checkbox", async () => {
    const harness = setup();
    await harness.loadView(makeView({ methods: [CARD] }));
    const { model, answerProject, settle } = harness;
    await answerProject([EMAIL]);
    model.values.edit(EMAIL, "a@b.co");
    model.dispatch({
      type: "consent",
      key: model.getSnapshot().key ?? { kind: "saved", id: "" },
      isChecked: true,
    });
    expect(model.getSnapshot().isSaveRequested).toBe(true);
    const pending = model.collect();
    await settle();
    expect(await pending).toMatchObject({ saveRequested: true });
  });

  it("a saved card answers its key with no entries", async () => {
    const { model, loadView, settle } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT] }));
    const pending = model.collect();
    await settle();
    const answer = await pending;
    if (!("selection" in answer)) throw new Error("not an answer");
    expect(answer.selection).toEqual({ kind: "saved", id: "pm_default" });
    expect(revealSensitive(answer.values)).toEqual({});
    expect(answer.edited).toEqual([]);
  });

  it("with nothing selected answers a field-less field_required and says so", async () => {
    const { model, loadView, announced, changes } = setup();
    await loadView(makeView({ methods: [] }));
    expect(await model.collect()).toEqual({ errors: [{ code: "field_required" }] });
    expect(announced.at(-1)).toBe("Select a payment method");
    expect(changes.at(-1)?.error).toEqual({
      code: "field_required",
      message: "Select a payment method",
    });
    expect(model.getSnapshot().isFrozen).toBe(false);
  });

  it("answers notReady before the view has arrived", async () => {
    expect(await setup().model.collect()).toEqual({ notReady: true });
  });

  it("a read-only element is not held to its rules", async () => {
    const { model, settle } = await ready();
    model.setOptions({ readOnly: true });
    const pending = model.collect();
    await settle();
    expect(await pending).toMatchObject({ selection: { type: "ideal" } });
  });
});

describe("secure_input.collect", () => {
  it("releases the security code only for the frozen saved key", async () => {
    const { model, loadView, settle, cvcCollect } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT, SAVED_OTHER] }));
    const request = { flowId: "f", parts: ["cardCvc" as const] };
    expect(
      model.collectCardParts({ ...request, selection: { kind: "saved", id: "pm_default" } }),
    ).toEqual({
      notReady: true,
    });
    void model.collect();
    await settle();
    expect(
      model.collectCardParts({ ...request, selection: { kind: "saved", id: "pm_other" } }),
    ).toEqual({
      notReady: true,
    });
    expect(cvcCollect).not.toHaveBeenCalled();
    model.collectCardParts({ ...request, selection: { kind: "saved", id: "pm_default" } });
    expect(cvcCollect).toHaveBeenCalledTimes(1);
  });

  it("releases the card only for the frozen new card, and nothing for a redirect method", async () => {
    const { model, loadView, settle, answerProject, cardCollect } = setup();
    await loadView(makeView({ methods: [CARD, IDEAL] }));
    await answerProject([]);
    const request = { flowId: "f", parts: ["cardNumber" as const] };
    const cardKey = { kind: "new" as const, category: "card", type: "card" };
    const pending = model.collect();
    await settle();
    await pending;
    expect(
      model.collectCardParts({
        ...request,
        selection: { kind: "new", category: "bank_redirect", type: "ideal" },
      }),
    ).toEqual({ notReady: true });
    expect(cardCollect).not.toHaveBeenCalled();
    model.collectCardParts({ ...request, selection: cardKey });
    expect(cardCollect).toHaveBeenCalledTimes(1);
    model.settled();
    expect(model.collectCardParts({ ...request, selection: cardKey })).toEqual({ notReady: true });
  });
});

describe("the controller's other messages", () => {
  it("payment.stale asks for the view and every projection again", async () => {
    const { model, loadView, answerProject, projectCalls, viewCalls } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    // The card (the default selection) and iDEAL have each asked once.
    expect(projectCalls.map(({ type }) => type)).toEqual(["card", "ideal"]);
    model.refresh();
    expect(viewCalls).toHaveLength(2);
    expect(projectCalls.map(({ type }) => type)).toEqual(["card", "ideal", "card", "ideal"]);
  });

  it("payment.errors shows the errors of rendered ids", async () => {
    const { model, loadView, answerProject, announced } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    model.showErrors([{ field: "billing.email", code: "field_invalid", message: "Not valid" }]);
    expect(model.values.errorOf("billing.email")).toBe("field_invalid");
    expect(model.getSnapshot().issue).toBeUndefined();
    expect(announced.at(-1)).toBe("Some payment details need attention.");
  });

  it("payment.errors for an id no field here renders shows the generic error and asks the form again", async () => {
    const { model, loadView, answerProject, projectCalls } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    model.showErrors([{ field: "billing.phone", code: "field_required", message: "Required" }]);
    expect(model.getSnapshot().issue).toBe("summary");
    expect(projectCalls.map(({ type }) => type)).toEqual(["card", "ideal", "ideal"]);
  });

  it("session completed clears the entries, the card and the code, even while frozen", async () => {
    const { model, loadView, answerProject, settle, clearCard, clearCvc } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    model.values.edit(EMAIL, "a@b.co");
    void model.collect();
    await settle();
    model.completed();
    expect(model.values.valueOf("billing.email")).toBe("");
    expect(clearCard).toHaveBeenCalled();
    expect(clearCvc).toHaveBeenCalled();
  });

  it("collapse closes the open method in an accordion and does nothing in tabs", async () => {
    const { model, loadView } = setup();
    await loadView();
    model.setOptions({ layout: "tabs" });
    model.collapse();
    expect(model.getSnapshot().effective.kind).not.toBe("none");
    model.setOptions({ layout: "accordion" });
    model.collapse();
    expect(model.getSnapshot().effective).toEqual({ kind: "none" });
  });
});

describe("what leaves the frame", () => {
  it("never puts an entry or a saved id in a public change or a warning", async () => {
    const { model, loadView, answerProject, changes, report } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT] }));
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await answerProject([EMAIL]);
    model.values.edit(EMAIL, "sentinel-value@example.com");
    model.dispatch({
      type: "consent",
      key: { kind: "new", category: "bank_redirect", type: "ideal" },
      isChecked: true,
    });
    const sent = JSON.stringify([changes, report.mock.calls]);
    expect(sent).not.toContain("sentinel-value");
    expect(sent).not.toContain("4242");
  });

  it("reports a failed projection by name only", async () => {
    const { model, loadView, projectCalls, report, settle } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    projectCalls.at(-1)?.reject(new Error("boom with sentinel"));
    await settle();
    expect(report).toHaveBeenCalledWith(["payment: schema unavailable"]);
  });
});

describe("dispose", () => {
  it("leaves no timer and no listener", async () => {
    const { model, loadView, settle } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT] }));
    void model.collect();
    await settle();
    model.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("what the frame is told and when", () => {
  async function withIdealChosen(fields = [EMAIL]) {
    const harness = setup();
    await harness.loadView();
    harness.model.dispatch({ type: "select.method", method: ref(IDEAL) });
    await harness.answerProject(fields);
    return harness;
  }

  it("reports a view that could not load by name only", async () => {
    const report = vi.fn();
    const model = createPaymentStore({
      requestView: () => Promise.reject(new Error("boom with sentinel")),
      requestProject: () => Promise.reject(new Error("unused")),
      enrich: () => Promise.reject(new Error("unused")),
      locale: () => "en",
      report,
      announce: vi.fn(),
      emitChange: vi.fn(),
      cardInputs: { card: { current: null }, cvc: { current: null } },
    });
    model.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith(["payment: methods unavailable"]);
    model.dispose();
  });

  it("notifies of options set before the view arrived", () => {
    const { model } = setup();
    const listener = vi.fn();
    model.subscribe(listener);
    model.setOptions({ layout: "tabs" });
    expect(listener).toHaveBeenCalled();
    expect(model.getSnapshot().options).toEqual({ layout: "tabs" });
  });

  it("shows the merchant's options as given, and keeps PayPal to the strip through a later change", async () => {
    const { model, loadView } = setup();
    await loadView(makeView({ methods: [CARD, PAYPAL] }));
    model.setStrip({ state: "shown", wallets: ["paypal"] });
    model.setOptions({ layout: "tabs" });
    expect(model.getSnapshot().options).toEqual({ layout: "tabs" });
    expect(model.getSnapshot().methods.map(({ type }) => type)).toEqual(["card"]);
  });

  it("emits no change for a view with nothing to select, and none that repeats the last", async () => {
    const { loadView, changes } = setup();
    await loadView(makeView({ methods: [] }));
    expect(changes).toEqual([]);
    const other = setup(makeView({ saved: [SAVED_DEFAULT] }));
    await other.loadView();
    const count = other.changes.length;
    await other.loadView();
    expect(other.changes).toHaveLength(count);
  });

  it("announces a saved card the customer picked", async () => {
    const { model, loadView, announced } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT, SAVED_OTHER] }));
    model.dispatch({ type: "select.saved", id: "pm_other" });
    expect(announced).toHaveLength(1);
    expect(announced[0]).toContain("4242");
  });

  it("calls a listener added during a notification from the next one, and none that left", async () => {
    const { model, loadView } = setup();
    await loadView();
    const late = vi.fn();
    const left = vi.fn(() => {
      leave();
      model.subscribe(late);
    });
    const leave = model.subscribe(left);
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    expect(late).not.toHaveBeenCalled();
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    expect(late).toHaveBeenCalledOnce();
    expect(left).toHaveBeenCalledOnce();
  });

  it("says nothing more once disposed, and aborts what it asked for", async () => {
    const { model, loadView, projectCalls, viewSignals, changes } = setup();
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    model.refresh();
    const listener = vi.fn();
    model.subscribe(listener);
    model.dispose();
    expect(viewSignals.at(-1)?.aborted).toBe(true);
    expect(projectCalls.at(-1)?.signal.aborted).toBe(true);
    const count = changes.length;
    model.dispatch({ type: "select.method", method: ref(KLARNA) });
    expect(changes).toHaveLength(count);
    expect(listener).not.toHaveBeenCalled();
  });

  it("publishes an error shown on a field, and its removal", async () => {
    const { model, changes } = await withIdealChosen();
    model.values.edit(EMAIL, "a@b.co");
    model.showErrors([{ field: "billing.email", code: "field_invalid", message: "Not valid" }]);
    expect(changes.at(-1)).toMatchObject({ complete: true, error: { code: "field_invalid" } });
    model.values.edit(EMAIL, "b@b.co");
    expect(changes.at(-1)).not.toHaveProperty("error");
  });

  it("is not empty once one of two required fields is filled", async () => {
    const { model, changes } = await withIdealChosen([EMAIL, NAME]);
    model.values.edit(EMAIL, "a@b.co");
    expect(changes.at(-1)).toMatchObject({ complete: false, empty: false });
  });

  it("asks for the fields of the country the customer typed", async () => {
    const { model, projectCalls } = await withIdealChosen([COUNTRY]);
    model.values.edit(COUNTRY, "DE");
    await vi.advanceTimersByTimeAsync(200);
    expect(projectCalls.at(-1)).toMatchObject({ type: "ideal", country: "DE" });
  });

  it("reports what was typed while it was frozen once it thaws", async () => {
    const { model, settle, changes } = await withIdealChosen();
    model.values.edit(EMAIL, "a@b.co");
    const pending = model.collect();
    await settle();
    await pending;
    model.values.edit(EMAIL, "");
    expect(changes.at(-1)).toMatchObject({ complete: true });
    model.settled();
    expect(changes.at(-1)).toMatchObject({ complete: false, empty: true });
  });

  it("reports a returning method's form from the entries it kept", async () => {
    const { model, loadView, changes } = await withIdealChosen();
    model.values.edit(EMAIL, "a@b.co");
    await loadView(makeView({ methods: [CARD, KLARNA] }));
    await loadView();
    model.dispatch({ type: "select.method", method: ref(IDEAL) });
    expect(changes.at(-1)).toMatchObject({ complete: true, selected: { type: "ideal" } });
  });

  it("restarts the safety time with every freeze", async () => {
    for (const isThawed of [true, false]) {
      const { model, settle } = await withIdealChosen();
      model.values.edit(EMAIL, "a@b.co");
      const freeze = async (): Promise<void> => {
        const pending = model.collect();
        await settle();
        await pending;
      };
      await freeze();
      await vi.advanceTimersByTimeAsync(FREEZE_SAFETY_MS / 2);
      if (isThawed) model.settled();
      await freeze();
      await vi.advanceTimersByTimeAsync(FREEZE_SAFETY_MS - 1);
      expect(model.getSnapshot().isFrozen).toBe(true);
    }
  });

  it("clear() empties the entries and the card inputs", async () => {
    const { model, clearCard, clearCvc } = await withIdealChosen();
    model.values.edit(EMAIL, "a@b.co");
    model.clear();
    expect(model.values.valueOf("billing.email")).toBe("");
    expect(clearCard).toHaveBeenCalledOnce();
    expect(clearCvc).toHaveBeenCalledOnce();
  });

  it("asks for the forms again when the locale changed", async () => {
    const { model, projectCalls, locale } = await withIdealChosen();
    const count = projectCalls.length;
    model.relocalize();
    expect(projectCalls).toHaveLength(count);
    locale.tag = "ar";
    model.relocalize();
    expect(projectCalls.length).toBeGreaterThan(count);
  });

  it("releases nothing for a redirect method, even the frozen one", async () => {
    const { model, settle, cardCollect } = await withIdealChosen([]);
    const pending = model.collect();
    await settle();
    await pending;
    const selection = { kind: "new" as const, category: "bank_redirect", type: "ideal" };
    expect(model.collectCardParts({ flowId: "f", parts: ["cardNumber"], selection })).toEqual({
      notReady: true,
    });
    expect(cardCollect).not.toHaveBeenCalled();
  });

  it("releases no code once a list moved the selection off the frozen card", async () => {
    const { model, loadView, settle, cvcCollect } = setup();
    await loadView(makeView({ saved: [SAVED_DEFAULT, SAVED_OTHER] }));
    const pending = model.collect();
    await settle();
    await pending;
    await loadView(makeView({ saved: [SAVED_OTHER] }));
    const selection = { kind: "saved" as const, id: "pm_default" };
    expect(model.collectCardParts({ flowId: "f", parts: ["cardCvc"], selection })).toEqual({
      notReady: true,
    });
    expect(cvcCollect).not.toHaveBeenCalled();
  });

  it("marks no field it does not render", async () => {
    const { model } = await withIdealChosen();
    model.showErrors([{ field: "billing.phone", code: "field_required", message: "Required" }]);
    expect(model.values.errorOf("billing.phone")).toBeUndefined();
  });

  it("asks the customer to select for an error without a field, and publishes it", async () => {
    const { model, loadView, changes } = setup();
    await loadView(makeView({ methods: [] }));
    model.showErrors([{ code: "field_required", message: "Required" }]);
    expect(model.getSnapshot().issue).toBe("select");
    expect(changes.at(-1)).toMatchObject({ error: { code: "field_required" } });
  });

  it("announces nothing for no errors", async () => {
    const { model, announced } = await withIdealChosen();
    const count = announced.length;
    model.showErrors([]);
    expect(announced).toHaveLength(count);
  });

  it.each(["another pick", "a confirm"] as const)("drops the generic error at %s", async (next) => {
    const { model, answerProject, settle } = await withIdealChosen();
    model.values.edit(EMAIL, "a@b.co");
    model.showErrors([{ field: "billing.phone", code: "field_required", message: "Required" }]);
    expect(model.getSnapshot().issue).toBe("summary");
    await answerProject([EMAIL]);
    if (next === "another pick") {
      model.dispatch({ type: "select.method", method: ref(KLARNA) });
    } else {
      const pending = model.collect();
      await settle();
      await pending;
    }
    expect(model.getSnapshot().issue).toBeUndefined();
  });
});

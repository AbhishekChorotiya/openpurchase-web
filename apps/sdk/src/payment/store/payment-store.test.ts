import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { field, projection, reply } from "../../shared/form-render/projection.fixtures.js";
import type { ProjectReply } from "../../shared/form-render/types.js";
import type { PaymentChange, PaymentView } from "../selection/selection-view.js";
import {
  CARD,
  IDEAL,
  KLARNA,
  ref,
  SAVED_DEFAULT,
  SAVED_OTHER,
  view as makeView,
} from "../selection/selection.fixtures.js";
import { FREEZE_SAFETY_MS, createPaymentStore, type PaymentStoreDeps } from "./payment-store.js";

const EMAIL = field("billing.email", { kind: "email", label: "Email" });
const NAME = field("billing.first_name", { kind: "name", label: "First name" });

interface ProjectCall {
  category: string;
  type: string;
  resolve: (value: ProjectReply) => void;
  reject: (reason: unknown) => void;
}

function setup(initial: PaymentView = makeView()) {
  const projectCalls: ProjectCall[] = [];
  const viewCalls: ((value: PaymentView) => void)[] = [];
  const changes: PaymentChange[] = [];
  const announced: string[] = [];
  const report = vi.fn();
  const cardCollect = vi.fn(() => ({ fieldErrors: [] }));
  const cvcCollect = vi.fn(() => ({ parts: markSensitive({}) }));
  const clearCard = vi.fn();
  const clearCvc = vi.fn();
  const deps: PaymentStoreDeps = {
    requestView: () =>
      new Promise((resolve) => {
        viewCalls.push(resolve);
      }),
    requestProject: (payload) =>
      new Promise((resolve, reject) => {
        projectCalls.push({ category: payload.category, type: payload.type, resolve, reject });
      }),
    enrich: (answer) =>
      Promise.resolve(projection(answer.schema.fields, {}, { complete: answer.schema.complete })),
    locale: () => "en",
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
  const model = createPaymentStore(deps);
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    let reply: unknown;
    void model.collect().then((value) => {
      reply = value;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(reply).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(reply).toEqual({ notReady: true });
  });

  it("carries the tick only while the consent shown is a checkbox", async () => {
    const harness = setup();
    await harness.loadView(makeView({ methods: [CARD] }));
    const { model, answerProject, settle } = harness;
    await answerProject([EMAIL]);
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "a@b.co");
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
    model.values.edit("billing.email", "sentinel-value@example.com");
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

// Tests the shared form model: the seed order, the check timing (blur, then every edit), collect, freeze-free reads and per-field notification.
import { describe, expect, it, vi } from "vitest";

import { createFormModel } from "./form-model.js";
import { COUNTRY, field, FIRST, projection } from "./projection.fixtures.js";

const EMAIL = field("email", { kind: "email", label: "Email", rules: [{ rule: "email" }] });
const STATE_TEXT = field("state", { kind: "state" });
const PHONE = field("phone", { kind: "phone", label: "Phone", required: false });

describe("check timing", () => {
  it("shows no error while typing before the field was left, then checks on blur and on every edit after it", () => {
    const model = createFormModel();
    model.edit(EMAIL, "Zq-not-an-address");
    expect(model.errorOf("email")).toBeUndefined();
    model.blur(EMAIL);
    expect(model.errorOf("email")).toBe("field_invalid");
    model.edit(EMAIL, "");
    expect(model.errorOf("email")).toBe("field_required");
    model.edit(EMAIL, "ada@example.com");
    expect(model.errorOf("email")).toBeUndefined();
    model.edit(EMAIL, "nope");
    expect(model.errorOf("email")).toBe("field_invalid");
  });

  it.each([
    { name: "a blank required field", value: "", code: "field_required" },
    { name: "an invalid email", value: "nope", code: "field_invalid" },
    { name: "a valid email", value: "ada@example.com", code: undefined },
  ])("checks $name on blur", ({ value, code }) => {
    const model = createFormModel();
    model.edit(EMAIL, value);
    model.blur(EMAIL);
    expect(model.errorOf("email")).toBe(code);
  });

  it("leaves an untouched optional field without an error on blur", () => {
    const model = createFormModel();
    model.blur(PHONE);
    expect(model.errorOf("phone")).toBeUndefined();
  });

  it("checks a field again on edit once an error was shown by the engine or by collect", () => {
    const model = createFormModel();
    model.setErrors([{ field: "email", code: "field_required" }]);
    model.edit(EMAIL, "nope");
    expect(model.errorOf("email")).toBe("field_invalid");
    const other = createFormModel();
    expect(other.validate([FIRST, EMAIL])).toEqual([
      { field: "first", code: "field_required", rule: "required" },
      { field: "email", code: "field_required", rule: "required" },
    ]);
    other.edit(FIRST, "Ada");
    expect(other.errorOf("first")).toBeUndefined();
    expect(other.errorIds()).toEqual(["email"]);
  });

  it("validate replaces earlier errors with what is wrong now", () => {
    const model = createFormModel();
    model.setErrors([{ field: "email", code: "field_invalid" }]);
    model.edit(FIRST, "Ada");
    model.edit(EMAIL, "ada@example.com");
    expect(model.validate([FIRST, EMAIL])).toEqual([]);
    expect(model.errorIds()).toEqual([]);
  });
});

describe("seed order", () => {
  const state = field("state", { kind: "select", options: [{ value: "CA" }, { value: "NY" }] });

  it.each([
    {
      name: "server default",
      server: { first: "Ada" },
      merchant: undefined,
      typed: undefined,
      out: "Ada",
    },
    {
      name: "merchant over server",
      server: { first: "Ada" },
      merchant: { first: "Grace" },
      typed: undefined,
      out: "Grace",
    },
    {
      name: "customer over both",
      server: { first: "Ada" },
      merchant: { first: "Grace" },
      typed: "Zoe",
      out: "Zoe",
    },
    {
      name: "customer emptiness over both",
      server: { first: "Ada" },
      merchant: { first: "Grace" },
      typed: "",
      out: "",
    },
  ])("$name", ({ server, merchant, typed, out }) => {
    const model = createFormModel();
    model.setDefaults(merchant);
    if (typed !== undefined) model.edit(FIRST, typed);
    model.seed(projection([FIRST], server));
    expect(model.valueOf("first")).toBe(out);
  });

  it("drops a default that is not an option, and a kept entry the new list no longer offers", () => {
    const model = createFormModel();
    model.seed(projection([COUNTRY], { country: "FR" }));
    expect(model.valueOf("country")).toBe("");
    model.edit(state, "NY");
    model.seed(projection([{ ...state, options: [{ value: "CA" }] }]));
    expect(model.valueOf("state")).toBe("");
  });

  it("seed leaves every error alone, so another method's projection cannot clear it", () => {
    const model = createFormModel();
    model.setErrors([
      { field: "first", code: "field_invalid" },
      { field: "state", code: "field_required" },
    ]);
    model.seed(projection([FIRST]));
    expect(model.errorIds()).toEqual(["first", "state"]);
  });

  it("dropGone keeps the errors of rendered ids and drops those of ids the projection does not render", () => {
    const model = createFormModel();
    model.setErrors([
      { field: "first", code: "field_invalid" },
      { field: "state", code: "field_required" },
    ]);
    model.dropGone(projection([FIRST]));
    expect(model.errorIds()).toEqual(["first"]);
  });

  it("shows an error set before its field was rendered once the field is seeded", () => {
    const model = createFormModel();
    model.setErrors([{ field: "state", code: "field_required" }]);
    model.seed(projection([FIRST]));
    model.seed(projection([STATE_TEXT]));
    expect(model.errorOf("state")).toBe("field_required");
  });
});

describe("collect reads", () => {
  it("returns every rendered id, blank when emptied, and the ids the customer changed", () => {
    const model = createFormModel();
    model.seed(projection([FIRST, PHONE], { phone: "123", first: "Ada" }));
    model.edit(PHONE, "");
    expect(model.entries([FIRST, PHONE])).toEqual({ first: "Ada", phone: "" });
    expect(model.edited([FIRST, PHONE])).toEqual(["phone"]);
  });

  it("clear empties every entry, drops errors, and the emptiness wins over a later default", () => {
    const model = createFormModel();
    model.seed(projection([FIRST], { first: "Ada" }));
    model.setErrors([{ field: "first", code: "field_invalid" }]);
    model.clear();
    expect(model.valueOf("first")).toBe("");
    expect(model.errorIds()).toEqual([]);
    model.seed(projection([FIRST], { first: "Ada" }));
    expect(model.valueOf("first")).toBe("");
  });

  it("shares one entry between two forms that render the same id", () => {
    const model = createFormModel();
    model.edit(EMAIL, "ada@example.com");
    model.seed(projection([EMAIL]));
    expect(model.valueOf("email")).toBe("ada@example.com");
  });
});

describe("notification", () => {
  it("wakes only the field whose value or error changed", () => {
    const model = createFormModel();
    const first = vi.fn();
    const email = vi.fn();
    const form = vi.fn();
    model.subscribeField("first", first);
    model.subscribeField("email", email);
    model.subscribe(form);
    const before = model.fieldVersion("email");
    model.edit(FIRST, "A");
    model.edit(FIRST, "Ad");
    expect(first).toHaveBeenCalledTimes(2);
    expect(email).not.toHaveBeenCalled();
    expect(form).toHaveBeenCalledTimes(2);
    expect(model.fieldVersion("email")).toBe(before);
    model.blur(EMAIL);
    expect(email).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(2);
  });

  it("does not wake anything when nothing changed", () => {
    const model = createFormModel();
    model.edit(FIRST, "Ada");
    const first = vi.fn();
    const unsubscribe = model.subscribeField("first", first);
    model.edit(FIRST, "Ada");
    model.blur(FIRST);
    model.clearErrors();
    expect(first).not.toHaveBeenCalled();
    unsubscribe();
    model.edit(FIRST, "Grace");
    expect(first).not.toHaveBeenCalled();
  });
});

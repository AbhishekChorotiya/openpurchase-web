import { describe, expect, it } from "vitest";

import { changeKey, deriveChange } from "./change-state.js";
import { field } from "./projection.fixtures.js";

const fields = [field("a"), field("b", { kind: "text", required: false })];
const valuesOf = (values: Record<string, string>) => (id: string) => values[id] ?? "";
const none = () => undefined;

describe("deriveChange", () => {
  it("is empty and incomplete when nothing is typed", () => {
    expect(deriveChange(fields, valuesOf({}), none)).toEqual({ complete: false, empty: true });
  });

  it("is complete when every shown field passes, and not empty", () => {
    expect(deriveChange(fields, valuesOf({ a: "x" }), none)).toEqual({
      complete: true,
      empty: false,
    });
  });

  it("reports the first shown error with its code and generic text", () => {
    const change = deriveChange(fields, valuesOf({ a: "x" }), (id) =>
      id === "b" ? { type: "field_invalid", message: "Not valid" } : undefined,
    );
    expect(change.error).toEqual({ code: "field_invalid", field: "b", message: "Not valid" });
    expect(changeKey(change)).toBe("true|false|b|field_invalid");
  });

  it("is incomplete with no fields", () => {
    expect(deriveChange([], valuesOf({}), none).complete).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { toRows } from "./layout-rows.js";
import { field } from "./projection-fixtures.js";

const withLayout = (id: string, row: string, weight: number) =>
  field(id, { kind: "text", layout: { row, weight } });

describe("toRows", () => {
  it("joins consecutive fields of one row and maps the weights to a static class", () => {
    const rows = toRows([
      withLayout("city", "r1", 1),
      withLayout("state", "r1", 1),
      withLayout("code", "r2", 1),
      withLayout("number", "r2", 2),
      withLayout("zip", "r3", 1),
    ]);
    expect(rows.map((row) => row.fields.map((f) => f.id))).toEqual([
      ["city", "state"],
      ["code", "number"],
      ["zip"],
    ]);
    expect(rows.map((row) => row.className)).toEqual([
      "@sm:grid-cols-2",
      "@sm:grid-cols-[1fr_2fr]",
      "",
    ]);
  });

  it("does not join a row split by another field, and gives a field with no layout its own row", () => {
    const rows = toRows([withLayout("a", "r", 1), field("b"), withLayout("c", "r", 1)]);
    expect(rows).toHaveLength(3);
  });

  it("puts the name group in one row and marks a phone pair", () => {
    const rows = toRows([
      field("first", { kind: "name", group: "name" }),
      field("last", { kind: "name", group: "name" }),
      field("code", { kind: "phone_country_code", group: "phone" }),
      field("phone", { kind: "phone", group: "phone" }),
    ]);
    expect(rows.map((row) => row.isPhone)).toEqual([false, true]);
    expect(rows[0]?.className).toBe("@sm:grid-cols-2");
  });

  it("uses a hostile row id only as a grouping key, never as a class", () => {
    const rows = toRows([withLayout("a", "<img onerror=x>", 1), withLayout("b", "a b", 3)]);
    expect(rows.map((row) => row.className).join(" ")).not.toMatch(/img|onerror|a b/);
    expect(rows).toHaveLength(2);
  });

  it("falls back to equal columns for weights it has no class for, at most four", () => {
    const many = [...Array(6).keys()].map((i) => withLayout(`f${i}`, "r", 1));
    expect(toRows(many)[0]?.className).toBe("@sm:grid-cols-4");
  });
});

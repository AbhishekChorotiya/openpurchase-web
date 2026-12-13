import { describe, expect, it } from "vitest";

import { createResolver } from "./resolver.js";
import { field, MESSAGES } from "./projection-fixtures.js";
import { fieldKey } from "./values.js";

const run = (fields: Parameters<typeof createResolver>[0], values: Record<string, string>) =>
  createResolver(fields, MESSAGES)(values, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });

describe("createResolver", () => {
  const fields = [
    field("name", { kind: "name" }),
    field("mail", { kind: "email", rules: [{ rule: "email" }] }),
  ];

  it("passes the values through when every shown field is valid", async () => {
    const values = { [fieldKey("name")]: "Ada", [fieldKey("mail")]: "ada@example.com" };
    expect(await run(fields, values)).toEqual({ values, errors: {} });
  });

  it("reports the code and the generic message by key, never the value", async () => {
    const result = await run(fields, { [fieldKey("mail")]: "Zq-7421" });
    expect(result.errors).toEqual({
      [fieldKey("name")]: { type: "field_required", message: "Required" },
      [fieldKey("mail")]: { type: "field_invalid", message: "Not valid" },
    });
    expect(JSON.stringify(result)).not.toContain("Zq-7421");
  });

  it("does not let a default satisfy a blank required field", async () => {
    const result = await run([field("name", { kind: "name" })], {});
    expect(Object.keys(result.errors)).toEqual([fieldKey("name")]);
  });
});

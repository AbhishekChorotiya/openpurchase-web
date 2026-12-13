import * as z from "zod/mini";
import { describe, expect, it } from "vitest";

import type { Checked } from "./checked.js";

// Compile-time guard: a mismatching schema yields a type that is not a schema.
const wrong = z.object({ a: z.number() });
const cast = wrong as unknown as Checked<{ a: string }, typeof wrong>;
// @ts-expect-error a mismatched Checked must not be usable as a schema
const asSchema: z.ZodMiniType = cast;

describe("Checked", () => {
  it("is a compile-time-only guard", () => {
    expect(asSchema).toBeDefined();
  });
});

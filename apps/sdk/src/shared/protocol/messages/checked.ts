// Type-only drift guard for schemas widened to a hand-written public type: `T` is the public type; a `Sensitive` brand, which zod cannot express, is compared as its plain value. The schema's output must be assignable to `T` with string unions widened to `string` (the schema keeps open unions open), and `T` without `readonly` to the schema's input; otherwise the type is `{ __schemaMismatch: T }`, which no schema slot accepts, so the drift fails to compile where the schema is used (`never` would not, since a cast to it is legal and it is assignable to anything).
import type { Sensitive } from "@openpurchase/core/lib";
import type * as z from "zod/mini";

type Deep<T, Widen extends boolean> =
  T extends Sensitive<infer V>
    ? Deep<V, Widen>
    : T extends string
      ? Widen extends true
        ? string
        : T
      : T extends readonly (infer E)[]
        ? Deep<E, Widen>[]
        : T extends object
          ? { -readonly [K in keyof T]: Deep<T[K], Widen> }
          : T;

export type Checked<T, S extends z.ZodMiniType> = [z.output<S>] extends [Deep<T, true>]
  ? [Deep<T, false>] extends [z.input<S>]
    ? z.ZodMiniType<T, T>
    : { __schemaMismatch: T }
  : { __schemaMismatch: T };

/** Identity at runtime; `checked<T>()(shape)` types the schema as `T`, or as a non-schema when it drifts from `T`. */
export function checked<T>() {
  function check<S extends z.ZodMiniType>(shape: S): Checked<T, S>;
  function check(shape: unknown): unknown {
    return shape;
  }
  return check;
}

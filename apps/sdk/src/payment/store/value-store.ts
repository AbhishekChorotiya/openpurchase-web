// The customer's entries by field id, for every method's form at once (one store, not one form per method): an id the
// forms of two methods share (`billing.email`) is one draft, so what is typed under iDEAL is still there under Klarna.
// Which ids are collected is decided by the selected method's projection, never by what the store holds.
import { keepIfOption, startValue } from "../../shared/form-render/values.js";
import type { Projection, RenderField } from "../../shared/form-render/types.js";

type ErrorCode = "field_required" | "field_invalid";

export interface ValueStore {
  /** The entry of `id`; blank for an id nothing has seeded or typed. */
  valueOf: (id: string) => string;
  errorOf: (id: string) => ErrorCode | undefined;
  /** Changes with every entry or error, for `useSyncExternalStore`. */
  version: () => number;
  subscribe: (listener: () => void) => () => void;
  /** The customer typed: the entry is kept over any later default, and the field's error goes. */
  edit: (id: string, value: string) => void;
  /** The merchant's `defaultValues`, used by the next projection that seeds an id the customer has not edited. */
  setDefaults: (defaults: Readonly<Record<string, string>> | undefined) => void;
  /** Applies a projection's defaults to the ids it renders, leaving what the customer edited. */
  seed: (projection: Projection) => void;
  setErrors: (errors: readonly { field: string; code: ErrorCode }[]) => void;
  clearErrors: () => void;
  /** Every rendered id, blank when the customer emptied it. */
  entries: (fields: readonly RenderField[]) => Record<string, string>;
  /** The ids among `fields` the customer changed. */
  edited: (fields: readonly RenderField[]) => string[];
  /** Empties every entry the store holds (the customer's own emptiness then wins over any default). */
  clear: () => void;
}

export function createValueStore(): ValueStore {
  const values = new Map<string, string>();
  const errors = new Map<string, ErrorCode>();
  const touched = new Set<string>();
  const listeners = new Set<() => void>();
  let defaults: Readonly<Record<string, string>> | undefined;
  let counter = 0;

  const notify = (): void => {
    counter += 1;
    for (const listener of [...listeners]) listener();
  };
  const valueOf = (id: string): string => values.get(id) ?? "";

  return {
    valueOf,
    errorOf: (id) => errors.get(id),
    version: () => counter,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    edit(id, value) {
      touched.add(id);
      if (valueOf(id) === value && !errors.has(id)) return;
      values.set(id, value);
      errors.delete(id);
      notify();
    },
    setDefaults(next) {
      defaults = next;
    },
    seed(projection) {
      let isChanged = false;
      for (const field of projection.fields) {
        const current = valueOf(field.id);
        const next = touched.has(field.id)
          ? keepIfOption(field, current)
          : startValue(field, projection, defaults);
        if (next === current) continue;
        values.set(field.id, next);
        isChanged = true;
      }
      if (isChanged) notify();
    },
    setErrors(found) {
      errors.clear();
      for (const { field, code } of found) errors.set(field, code);
      notify();
    },
    clearErrors() {
      if (errors.size === 0) return;
      errors.clear();
      notify();
    },
    entries: (fields) => Object.fromEntries(fields.map(({ id }) => [id, valueOf(id)])),
    edited: (fields) => fields.filter(({ id }) => touched.has(id)).map(({ id }) => id),
    clear() {
      for (const id of values.keys()) {
        values.set(id, "");
        touched.add(id);
      }
      errors.clear();
      notify();
    },
  };
}

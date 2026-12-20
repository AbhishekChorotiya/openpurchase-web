// The customer's entries by field id: one draft for every form of a frame (an id two forms share is one entry).
// Timing: a field is checked when the customer leaves it; once it has been checked (or shown an error) every edit
// checks it again; the whole form is checked at collect. A field re-renders only when its own value or error changes.
import { markSensitive } from "@openpurchase/core/lib";
import { validateForm } from "@openpurchase/core/forms";

import type { Projection, RenderField } from "./types.js";
import { keepIfOption, startValue } from "./values.js";

type ErrorCode = "field_required" | "field_invalid";
interface FoundError {
  readonly field: string;
  readonly code: ErrorCode;
}

export interface FormModel {
  valueOf: (id: string) => string;
  errorOf: (id: string) => ErrorCode | undefined;
  /** The ids that have an error, shown or not. */
  errorIds: () => string[];
  /** Changes with every entry or error of the form, for `useSyncExternalStore`. */
  version: () => number;
  subscribe: (listener: () => void) => () => void;
  /** Changes only when the value or the error of `id` changes, for a field's own `useSyncExternalStore`. */
  fieldVersion: (id: string) => number;
  subscribeField: (id: string, listener: () => void) => () => void;
  /** The customer typed: the entry is kept over any later default; a field already left or in error is checked again. */
  edit: (field: RenderField, value: string) => void;
  /** The customer left the field: the first check, and every edit after it re-checks. */
  blur: (field: RenderField) => void;
  /** Checks every field with core's rules (collect), shows what is wrong and returns it. */
  validate: (fields: readonly RenderField[]) => ReturnType<typeof validateForm>;
  /** The merchant's `defaultValues`, used by the next projection that seeds an id the customer has not edited. */
  setDefaults: (defaults: Readonly<Record<string, string>> | undefined) => void;
  /** Applies a projection's defaults to the ids it renders, leaving what the customer edited and every error. */
  seed: (projection: Projection) => void;
  /** Drops the errors of ids the projection does not render (a form with one projection, when its fields change). */
  dropGone: (projection: Projection) => void;
  /** Shows the errors the engine found, in place of the earlier ones; an id not rendered yet shows when it appears. */
  setErrors: (errors: readonly FoundError[]) => void;
  clearErrors: () => void;
  /** Every rendered id, blank when the customer emptied it. */
  entries: (fields: readonly RenderField[]) => Record<string, string>;
  /** The ids among `fields` the customer changed. */
  edited: (fields: readonly RenderField[]) => string[];
  /** Empties every entry (the customer's own emptiness then wins over any default). */
  clear: () => void;
}

export function createFormModel(): FormModel {
  const values = new Map<string, string>();
  const errors = new Map<string, ErrorCode>();
  const touched = new Set<string>();
  const left = new Set<string>();
  const listeners = new Set<() => void>();
  const fieldListeners = new Map<string, Set<() => void>>();
  const fieldVersions = new Map<string, number>();
  let defaults: Readonly<Record<string, string>> | undefined;
  let counter = 0;

  const notify = (changed: Iterable<string>): void => {
    const ids = new Set(changed);
    if (ids.size === 0) return;
    counter += 1;
    for (const id of ids) {
      fieldVersions.set(id, (fieldVersions.get(id) ?? 0) + 1);
      for (const listener of [...(fieldListeners.get(id) ?? [])]) listener();
    }
    for (const listener of [...listeners]) listener();
  };
  const valueOf = (id: string): string => values.get(id) ?? "";
  const found = (field: RenderField): ErrorCode | undefined =>
    validateForm({ fields: [field] }, markSensitive({ [field.id]: valueOf(field.id) }))[0]?.code;
  /** Sets or drops the error of `id`; true when that changed it. */
  const setError = (id: string, code: ErrorCode | undefined): boolean => {
    if (errors.get(id) === code) return false;
    if (code === undefined) errors.delete(id);
    else errors.set(id, code);
    return true;
  };

  return {
    valueOf,
    errorOf: (id) => errors.get(id),
    errorIds: () => [...errors.keys()],
    version: () => counter,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fieldVersion: (id) => fieldVersions.get(id) ?? 0,
    subscribeField(id, listener) {
      const own = fieldListeners.get(id) ?? new Set<() => void>();
      own.add(listener);
      fieldListeners.set(id, own);
      return () => own.delete(listener);
    },
    edit(field, value) {
      const { id } = field;
      touched.add(id);
      const isChanged = valueOf(id) !== value;
      values.set(id, value);
      const isErrorChanged = setError(id, left.has(id) ? found(field) : undefined);
      if (isChanged || isErrorChanged) notify([id]);
    },
    blur(field) {
      left.add(field.id);
      if (setError(field.id, found(field))) notify([field.id]);
    },
    validate(fields) {
      const all = validateForm(
        { fields },
        markSensitive(Object.fromEntries(fields.map(({ id }) => [id, valueOf(id)]))),
      );
      const changed = new Set(errors.keys());
      errors.clear();
      for (const { field, code } of all) {
        errors.set(field, code);
        changed.add(field);
      }
      for (const { id } of fields) left.add(id);
      notify(changed);
      return all;
    },
    setDefaults(next) {
      defaults = next;
    },
    dropGone(projection) {
      const shown = new Set(projection.fields.map(({ id }) => id));
      const gone = [...errors.keys()].filter((id) => !shown.has(id));
      for (const id of gone) errors.delete(id);
      notify(gone);
    },
    seed(projection) {
      const changed = new Set<string>();
      for (const field of projection.fields) {
        const current = valueOf(field.id);
        const next = touched.has(field.id)
          ? keepIfOption(field, current)
          : startValue(field, projection, defaults);
        // Every rendered id is held, so `clear` reaches it too.
        values.set(field.id, next);
        if (next !== current) changed.add(field.id);
      }
      notify(changed);
    },
    setErrors(next) {
      const changed = new Set(errors.keys());
      errors.clear();
      for (const { field, code } of next) {
        errors.set(field, code);
        left.add(field);
        changed.add(field);
      }
      notify(changed);
    },
    clearErrors() {
      const changed = [...errors.keys()];
      errors.clear();
      notify(changed);
    },
    entries: (fields) => Object.fromEntries(fields.map(({ id }) => [id, valueOf(id)])),
    edited: (fields) => fields.filter(({ id }) => touched.has(id)).map(({ id }) => id),
    clear() {
      const changed = new Set(errors.keys());
      errors.clear();
      for (const [id, value] of values) {
        if (value !== "") changed.add(id);
        values.set(id, "");
        touched.add(id);
      }
      left.clear();
      notify(changed);
    },
  };
}

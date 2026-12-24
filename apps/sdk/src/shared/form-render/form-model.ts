// The customer's entries by field id: one draft for every form of a frame (an id two forms share is one entry).
// Timing: a field is checked when the customer leaves it; once it has been checked (or shown an error) every edit
// checks it again; the whole form is checked at collect. A field re-renders only when its own value or error changes.
// An entry holds what the customer typed; a field with a list reads it as the option it names (`optionValue`).
import { markSensitive } from "@openpurchase/core/lib";
import { validateForm } from "@openpurchase/core/forms";

import type { Projection, RenderField } from "./projection.js";
import { isOption, keepIfOption, optionValue, startValue } from "./values.js";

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
  /**
   * The customer typed or chose: the entry is kept over any later default; a field already left or in error is checked
   * again. `isTyped` marks a text input's text, which is kept even when a later list lacks it (a choice is not).
   */
  edit: (field: RenderField, value: string, isTyped?: boolean) => void;
  /** The field is shown as its list: an entry that names an option becomes that choice. */
  settle: (field: RenderField) => void;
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
  /** Every rendered id, blank when the customer emptied it or typed what the field's list lacks. */
  entries: (fields: readonly RenderField[]) => Record<string, string>;
  /** The ids among `fields` the customer changed. */
  edited: (fields: readonly RenderField[]) => string[];
  /** Empties every entry (the customer's own emptiness then wins over any default). */
  clear: () => void;
}

// Who hears of a change: the listeners of the whole form, and those of each field.
function createNotifier() {
  const listeners = new Set<() => void>();
  const fieldListeners = new Map<string, Set<() => void>>();
  const fieldVersions = new Map<string, number>();
  let counter = 0;
  return {
    notify: (changed: Iterable<string>): void => {
      const ids = new Set(changed);
      if (ids.size === 0) return;
      counter += 1;
      for (const id of ids) {
        fieldVersions.set(id, (fieldVersions.get(id) ?? 0) + 1);
        for (const listener of [...(fieldListeners.get(id) ?? [])]) listener();
      }
      for (const listener of [...listeners]) listener();
    },
    version: (): number => counter,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fieldVersion: (id: string): number => fieldVersions.get(id) ?? 0,
    subscribeField(id: string, listener: () => void): () => void {
      const own = fieldListeners.get(id) ?? new Set<() => void>();
      own.add(listener);
      fieldListeners.set(id, own);
      return () => own.delete(listener);
    },
  };
}

// A state chosen for one country is not one of another, even where the codes match (WA): it waits for its own country to
// come back. Typed text stays.
function createStateSwap({
  values,
  errors,
  touched,
  chosen,
}: {
  values: Map<string, string>;
  errors: Map<string, ErrorCode>;
  touched: ReadonlySet<string>;
  chosen: Set<string>;
}) {
  // The chosen state of a country the customer has since left, by state id.
  const waiting = new Map<string, { readonly country: string; readonly state: string }>();
  return {
    forget: (id: string): boolean => waiting.delete(id),
    clear: (): void => {
      waiting.clear();
    },
    /** The customer changed a country from `from` to `to`; returns the ids whose entry changed. */
    swap(countryId: string, from: string, to: string): string[] {
      const id = countryId.replace(/country$/, "state");
      if (id === countryId) return [];
      const before = values.get(id) ?? "";
      if (chosen.has(id) && touched.has(id)) {
        waiting.set(id, { country: from, state: before });
        chosen.delete(id);
        values.set(id, "");
        errors.delete(id);
      }
      const kept = waiting.get(id);
      if (kept?.country === to) {
        waiting.delete(id);
        chosen.add(id);
        values.set(id, kept.state);
      }
      return (values.get(id) ?? "") === before ? [] : [id];
    },
  };
}

export function createFormModel(): FormModel {
  const values = new Map<string, string>();
  const errors = new Map<string, ErrorCode>();
  const touched = new Set<string>();
  const left = new Set<string>();
  // The ids whose entry was chosen from a list.
  const chosen = new Set<string>();
  // The option values each id was last seeded with.
  const seededLists = new Map<string, string>();
  const { notify, ...subscriptions } = createNotifier();
  const states = createStateSwap({ values, errors, touched, chosen });
  let defaults: Readonly<Record<string, string>> | undefined;
  const valueOf = (id: string): string => values.get(id) ?? "";
  const check = (fields: readonly RenderField[]): ReturnType<typeof validateForm> =>
    validateForm(
      { fields },
      markSensitive(
        Object.fromEntries(
          fields.map((field) => [field.id, optionValue(field, valueOf(field.id))]),
        ),
      ),
    );
  const found = (field: RenderField): ErrorCode | undefined => check([field])[0]?.code;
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
    ...subscriptions,
    edit(field, value, isTyped = false) {
      const { id } = field;
      touched.add(id);
      if (!isTyped && isOption(field, value)) chosen.add(id);
      else chosen.delete(id);
      // A new entry wins over the one set aside.
      states.forget(id);
      const previous = valueOf(id);
      const isChanged = previous !== value;
      values.set(id, value);
      const isErrorChanged = setError(id, left.has(id) ? found(field) : undefined);
      const changed = isChanged || isErrorChanged ? [id] : [];
      if (isChanged && field.kind === "country") changed.push(...states.swap(id, previous, value));
      notify(changed);
    },
    settle(field) {
      const { id } = field;
      const current = valueOf(id);
      const named = optionValue(field, current);
      if (!isOption(field, named)) return;
      chosen.add(id);
      if (named === current) return;
      values.set(id, named);
      notify([id]);
    },
    blur(field) {
      left.add(field.id);
      if (setError(field.id, found(field))) notify([field.id]);
    },
    validate(fields) {
      const all = check(fields);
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
        let next = current;
        if (!touched.has(field.id)) next = startValue(field, projection, defaults);
        else if (chosen.has(field.id)) next = keepIfOption(field, current);
        // Every rendered id is held, so `clear` reaches it too.
        values.set(field.id, next);
        if (next !== current) changed.add(field.id);
        // A list that arrived, changed or went judges the text of a field the customer has already left.
        const list = field.options?.map((option) => option.value).join() ?? "";
        const isRelisted = seededLists.has(field.id) && seededLists.get(field.id) !== list;
        seededLists.set(field.id, list);
        if (isRelisted && next !== "" && left.has(field.id) && setError(field.id, found(field))) {
          changed.add(field.id);
        }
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
    entries: (fields) =>
      Object.fromEntries(
        fields.map((field) => [
          field.id,
          keepIfOption(field, optionValue(field, valueOf(field.id))),
        ]),
      ),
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
      chosen.clear();
      states.clear();
      notify(changed);
    },
  };
}

// The address element's form: React Hook Form over the controller's projection, with core's validation.
import { markSensitive, type Sensitive } from "@openpurchase/core/lib";
import { validateForm } from "@openpurchase/core/forms";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useForm, useWatch } from "react-hook-form";

import { announce } from "../a11y/live-region.js";
import { useAddressMessage } from "./address-messages.jsx";
import { changeKey, deriveChange, EMPTY_CHANGE_KEY } from "./change-state.js";
import { FieldView } from "./field-view.jsx";
import { toRows } from "./layout-rows.js";
import type { ProjectionStore } from "./projection-store.js";
import { createResolver, readValue, type Values } from "./resolver.js";
import type { AddressChange, ValidationMessages, Projection, RenderField } from "./types.js";
import { fieldKey, keepIfOption, startValue } from "./values.js";

type ErrorCode = "field_required" | "field_invalid";

type CollectResult =
  // Every rendered id (blank when the customer emptied it) and the ids the customer changed.
  | {
      readonly values: Sensitive<Readonly<Record<string, string>>>;
      readonly edited: string[];
    }
  // No projection has arrived, so no field is rendered.
  | { readonly notReady: true }
  | {
      readonly errors: { field: string; code: ErrorCode; rule?: string }[];
    };

export interface AddressFormHandle {
  /**
   * Sends a pending country change, waits for the projection (the frame's one wait), then answers with the entries or, when
   * `validate` is set, with what is wrong. Without it (a saved card) the entries are returned unchecked and nothing is shown.
   */
  collect: (request: { validate: boolean }) => Promise<CollectResult>;
  /** Focuses the first invalid field, else the first field. */
  focus: () => void;
  /** Empties every field, e.g. after the payment succeeded (doc 09 §4). */
  clear: () => void;
  /** Shows errors the engine found; an id the form does not render yet shows when it appears. */
  showErrors: (errors: readonly { field: string; code: ErrorCode }[]) => void;
}

export interface AddressFormProps {
  readonly ref?: Ref<AddressFormHandle>;
  readonly store: ProjectionStore;
  readonly options: {
    readonly disabled?: boolean;
    readonly defaultValues?: Readonly<Record<string, string>>;
  };
  /** Called only when the public change differs from the last one; it never carries values. */
  readonly onChange: (change: AddressChange) => void;
}

function useProjection(store: ProjectionStore): Projection | undefined {
  return useSyncExternalStore(store.subscribe, store.get);
}

const NO_FIELDS: readonly RenderField[] = [];
const NO_MESSAGES: ValidationMessages = { field_required: "", field_invalid: "" };

export function AddressForm({ ref, store, options, onChange }: AddressFormProps) {
  const message = useAddressMessage();
  const projection = useProjection(store);
  const fields = projection?.fields ?? NO_FIELDS;
  const resolver = useMemo(
    () => createResolver(fields, projection?.messages ?? NO_MESSAGES),
    [fields, projection?.messages],
  );
  const form = useForm<Values>({
    mode: "onTouched",
    reValidateMode: "onChange",
    criteriaMode: "firstError",
    shouldUnregister: false,
    resolver,
  });
  // Keys of fields the customer changed: a later projection never overwrites those.
  const edited = useRef(new Set<string>());
  const summary = useRef<HTMLParagraphElement>(null);
  // A focus request that arrives before the first field exists is applied when it does.
  const isFocusPending = useRef(false);
  const { errors } = form.formState;
  const values = useWatch({ control: form.control });
  // The errors as of the last render, for the reply handler below.
  const shownErrors = useRef(errors);
  useEffect(() => {
    shownErrors.current = errors;
  }, [errors]);

  // Applied in the reply handler (not from the rendered schema), so a recompile keeps errors and touched state.
  const { defaultValues } = options;
  useEffect(() => {
    const seed = (next: Projection): void => {
      // An error of a field this projection does not render has nothing to point at.
      const nextKeys = new Set(next.fields.map((field) => fieldKey(field.id)));
      const gone = Object.keys(shownErrors.current).filter((key) => !nextKeys.has(key));
      if (gone.length > 0) form.clearErrors(gone);
      for (const field of next.fields) {
        const key = fieldKey(field.id);
        const current = readValue(form.getValues(), key);
        const value = edited.current.has(key)
          ? keepIfOption(field, current)
          : startValue(field, next, defaultValues);
        if (value !== current) {
          form.setValue(key, value, {
            shouldDirty: false,
            shouldValidate: false,
            shouldTouch: false,
          });
        }
      }
    };
    return store.onApply(seed);
  }, [form, store, defaultValues]);

  const countryId = projection?.dependsOnCountry;
  const country = countryId === undefined ? undefined : values[fieldKey(countryId)];
  useEffect(() => {
    if (country !== undefined) store.countryChanged(country);
  }, [store, country]);

  const change = deriveChange(
    fields,
    (id) => values[fieldKey(id)] ?? "",
    (id) => {
      const error = errors[fieldKey(id)];
      return error === undefined ? undefined : { type: error.type, message: error.message ?? "" };
    },
  );
  const lastKey = useRef(EMPTY_CHANGE_KEY);
  useEffect(() => {
    const key = changeKey(change);
    if (key === lastKey.current) return;
    lastKey.current = key;
    onChange(change);
  }, [change, onChange]);

  useImperativeHandle(
    ref,
    () => ({
      async collect({ validate }) {
        const countryField = store.get()?.dependsOnCountry;
        if (countryField !== undefined)
          store.countryChanged(readValue(form.getValues(), fieldKey(countryField)));
        await store.settle();
        const projected = store.get();
        if (projected === undefined) return { notReady: true };
        const shown = projected.fields;
        const entries = shown.map(
          (field) => [field.id, readValue(form.getValues(), fieldKey(field.id))] as const,
        );
        // A disabled element is not part of the payment, so it is not held to its rules; a saved card is never refused.
        const found =
          options.disabled || !validate
            ? []
            : validateForm({ fields: shown }, markSensitive(Object.fromEntries(entries)));
        if (found.length > 0) {
          announce(message("address.errors.summary"));
          await form.trigger();
          return { errors: [...found] };
        }
        // A blank entry stays: the customer's emptied field must win over any default.
        return {
          values: markSensitive(Object.fromEntries(entries)),
          edited: shown
            .filter((field) => edited.current.has(fieldKey(field.id)))
            .map(({ id }) => id),
        };
      },
      focus() {
        const shown = store.get()?.fields ?? NO_FIELDS;
        const invalid = shown.find((field) => form.getFieldState(fieldKey(field.id)).invalid);
        const target = invalid ?? shown[0];
        isFocusPending.current = target === undefined;
        if (invalid === undefined && summary.current) summary.current.focus();
        else if (target) form.setFocus(fieldKey(target.id));
      },
      clear() {
        const shown = store.get()?.fields ?? NO_FIELDS;
        for (const field of shown) edited.current.add(fieldKey(field.id));
        form.reset(Object.fromEntries(shown.map((field) => [fieldKey(field.id), ""])));
      },
      showErrors(found) {
        const messages = store.get()?.messages ?? NO_MESSAGES;
        for (const error of found) {
          form.setError(fieldKey(error.field), { type: error.code, message: messages[error.code] });
        }
        if (found.length > 0) announce(message("address.errors.summary"));
      },
    }),
    [form, store, options.disabled, message],
  );

  useEffect(() => {
    const [first] = fields;
    if (first === undefined || !isFocusPending.current) return;
    isFocusPending.current = false;
    form.setFocus(fieldKey(first.id));
  }, [fields, form]);

  const rows = useMemo(() => toRows(fields), [fields]);
  const shownKeys = new Set(fields.map((field) => fieldKey(field.id)));
  const hasUnshownError = Object.keys(errors).some((key) => !shownKeys.has(key));
  const onEdit = (key: string): void => {
    edited.current.add(key);
  };

  return (
    <div className="@container">
      <fieldset className="m-0 flex min-w-0 flex-col gap-stack border-0 p-0" data-part="container">
        <legend className="sr-only">{message("address.group.label")}</legend>
        {fields.length === 0 && (
          <p role="status" className="sr-only">
            {message("address.loading.label")}
          </p>
        )}
        {rows.map((row) => (
          <div
            key={row.key}
            className={`grid grid-cols-1 gap-inline ${row.className}`}
            {...(row.isPhone && {
              role: "group",
              "aria-label": message("address.phone.group.label"),
            })}
          >
            {row.fields.map((field) => (
              <FieldView
                key={field.id}
                field={field}
                control={form.control}
                isDisabled={options.disabled === true}
                onEdit={onEdit}
              />
            ))}
          </div>
        ))}
        {hasUnshownError && (
          <p ref={summary} tabIndex={-1} className="text-caption text-error" data-part="error-text">
            {message("address.errors.summary")}
          </p>
        )}
      </fieldset>
    </div>
  );
}

// The address element's form: the shared form model and field renderer over the controller's projection, with core's validation.
import { markSensitive, type Sensitive } from "@openpurchase/core/lib";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { announce } from "../a11y/live-region.js";
import { useAddressMessage } from "./address-messages.jsx";
import { changeKey, deriveChange, EMPTY_CHANGE_KEY } from "./change-state.js";
import { FieldView } from "./field-view.jsx";
import { createFormModel } from "./form-model.js";
import { toRows } from "./layout-rows.js";
import type { ProjectionStore } from "./projection-store.js";
import type { AddressChange, ValidationMessages, Projection, RenderField } from "./types.js";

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
  const messages = projection?.messages ?? NO_MESSAGES;
  const [model] = useState(createFormModel);
  useSyncExternalStore(model.subscribe, model.version);
  const container = useRef<HTMLFieldSetElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  // A focus request that arrives before the first field exists is applied when it does.
  const isFocusPending = useRef(false);
  const focusField = (id: string): void => {
    const element = container.current?.elements.namedItem(id);
    if (element instanceof HTMLElement) element.focus();
  };

  // Applied in the reply handler (not from the rendered schema), so a recompile keeps errors and the customer's edits.
  const { defaultValues } = options;
  useEffect(() => {
    model.setDefaults(defaultValues);
    return store.onApply((appliedProjection) => {
      model.dropGone(appliedProjection);
      model.seed(appliedProjection);
    });
  }, [model, store, defaultValues]);

  const countryId = projection?.dependsOnCountry;
  const country = countryId === undefined ? undefined : model.valueOf(countryId);
  useEffect(() => {
    if (country !== undefined) store.countryChanged(country);
  }, [store, country]);

  const change = deriveChange(fields, model.valueOf, (id) => {
    const code = model.errorOf(id);
    return code === undefined ? undefined : { type: code, message: messages[code] };
  });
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
        if (countryField !== undefined) store.countryChanged(model.valueOf(countryField));
        await store.settle();
        const projected = store.get();
        if (projected === undefined) return { notReady: true };
        const shown = projected.fields;
        // A disabled element is not part of the payment, so it is not held to its rules; a saved card is never refused.
        const found = options.disabled || !validate ? [] : model.validate(shown);
        if (found.length > 0) {
          announce(message("address.errors.summary"));
          return { errors: [...found] };
        }
        // A blank entry stays: the customer's emptied field must win over any default.
        return {
          values: markSensitive(model.entries(shown)),
          edited: model.edited(shown),
        };
      },
      focus() {
        const shown = store.get()?.fields ?? NO_FIELDS;
        const invalid = shown.find((field) => model.errorOf(field.id) !== undefined);
        const target = invalid ?? shown[0];
        isFocusPending.current = target === undefined;
        if (invalid === undefined && summary.current) summary.current.focus();
        else if (target) focusField(target.id);
      },
      clear() {
        model.clear();
      },
      showErrors(found) {
        model.setErrors(found);
        if (found.length > 0) announce(message("address.errors.summary"));
      },
    }),
    [model, store, options.disabled, message],
  );

  useEffect(() => {
    const [first] = fields;
    if (first === undefined || !isFocusPending.current) return;
    isFocusPending.current = false;
    focusField(first.id);
  }, [fields]);

  const rows = useMemo(() => toRows(fields), [fields]);
  const shownIds = new Set(fields.map((field) => field.id));
  const hasUnshownError = model.errorIds().some((id) => !shownIds.has(id));

  return (
    <div className="@container">
      <fieldset
        ref={container}
        className="m-0 flex min-w-0 flex-col gap-stack border-0 p-0"
        data-part="container"
      >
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
                model={model}
                messages={messages}
                isDisabled={options.disabled === true}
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

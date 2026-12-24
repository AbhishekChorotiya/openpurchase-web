// The errors the payment frame shows: the one its public change carries, and those `payment.errors` brings.
import type * as z from "zod/mini";

import type { FormModel } from "../../shared/form-render/form-model.js";
import type { controllerToPayment } from "../../shared/protocol/messages/sibling/controller-payment.js";
import { paymentMessage } from "../payment-text.js";
import type { PaymentChange } from "../selection/selection-view.js";
import type { MethodProjections } from "./method-projections.js";
import type { PaymentSnapshot } from "./payment-snapshot.js";

export type ShownErrors = z.output<
  (typeof controllerToPayment)["requests"]["payment.errors"]["request"]
>["errors"];

/** The first shown error of the selected method's form, in schema order, worded by the projection's generic messages. */
export function shownError(
  current: PaymentSnapshot,
  values: FormModel,
  projections: MethodProjections,
): PaymentChange["error"] {
  if (current.effective.kind === "none") {
    return current.issue === "select"
      ? { code: "field_required", message: paymentMessage("payment.select.required") }
      : undefined;
  }
  if (current.effective.kind === "saved") return undefined;
  const projection = projections.peek(current.effective.method)?.get();
  for (const field of projection?.fields ?? []) {
    const code = values.errorOf(field.id);
    if (code !== undefined && projection) {
      return { code, field: field.id, message: projection.messages[code] };
    }
  }
  return undefined;
}

/** Shows each error at its field; the result is what to show apart from the fields, if anything. */
export function applyFieldErrors(
  errors: ShownErrors,
  { effective }: PaymentSnapshot,
  values: FormModel,
  projections: MethodProjections,
): PaymentSnapshot["issue"] {
  const store = effective.kind === "method" ? projections.peek(effective.method) : undefined;
  const rendered = new Set(store?.get()?.fields.map(({ id }) => id));
  const named = errors.flatMap(({ field, code }) => (field === undefined ? [] : [{ field, code }]));
  values.setErrors(named.filter(({ field }) => rendered.has(field)));
  if (!errors.some(({ field }) => field === undefined || !rendered.has(field))) return undefined;
  // An id no field of this frame renders: the generic error shows, and the form is asked for again.
  if (effective.kind === "method") projections.forMethod(effective.method).refresh();
  return errors.some(({ field }) => field === undefined) ? "select" : "summary";
}

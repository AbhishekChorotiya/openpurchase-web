// The forms of the payment frame: each method's projection over the one set of entries, and what they report into the
// selection.
import type { FormModel } from "../../shared/form-render/form-model.js";
import { type Event, panelKey } from "../selection/reducer.js";
import {
  createMethodProjections,
  type MethodProjections,
  type MethodProjectionsOptions,
  panelOf,
} from "./method-projections.js";
import type { PaymentSnapshot } from "./payment-snapshot.js";

export function createPaymentForms({
  request,
  enrich,
  locale,
  report,
  values,
  current,
  dispatch,
}: Pick<MethodProjectionsOptions, "request" | "enrich" | "locale"> & {
  report: (issues: string[]) => void;
  values: FormModel;
  current: () => PaymentSnapshot;
  dispatch: (event: Event) => void;
}): {
  projections: MethodProjections;
  /** What each method's form reports, recomputed from its projection and the entries: the UI sends none of it. */
  syncPanels: () => void;
  /**
   * Asks for the selected method's form the first time, and again when a country it follows was chosen since, here or
   * under another method: that country's fields and states.
   */
  syncMethod: () => void;
} {
  const projections = createMethodProjections({
    request,
    enrich,
    locale,
    valueOf: values.valueOf,
    onUnavailable: () => {
      report(["payment: schema unavailable"]);
    },
    onApply: (projection) => {
      values.seed(projection);
      // A form with no field to seed still reports that it settled.
      syncPanels();
    },
  });

  function syncPanels(): void {
    for (const method of current().state.available.methods) {
      const projection = projections.peek(method)?.get();
      if (!projection) continue;
      const panel = panelOf(projection, values.valueOf);
      const known = current().state.panels[panelKey(method)];
      if (known?.complete !== panel.complete || known.empty !== panel.empty) {
        dispatch({ type: "panel", method, ...panel });
      }
    }
  }

  function syncMethod(): void {
    const { effective } = current();
    if (effective.kind !== "method") return;
    projections.forMethod(effective.method);
    projections.countryChanged(effective.method);
  }

  return { projections, syncPanels, syncMethod };
}

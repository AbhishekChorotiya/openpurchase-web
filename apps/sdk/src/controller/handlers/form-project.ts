// Sibling-link handler for form.project: the billing fields the address frame renders, with labels in its locale.
// SECURITY: the reply holds the customer's prefill (`defaults`, Sensitive) and travels on a sibling link only; nothing here is logged.
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import { localizeProjectionSchema, type ProjectedSchema } from "@openpurchase/core/session";
import type { SessionEngine } from "@openpurchase/core/session";

import { createFormLabels, type FormMessages } from "../messages/form-labels.js";

interface FormProjectRequest {
  mode: "billing";
  country?: Sensitive<string> | undefined;
  locale: string;
}

interface FormProjectReply {
  schema: ProjectedSchema;
  defaults: Sensitive<Readonly<Record<string, string>>>;
  messages: { field_required: string; field_invalid: string };
}

export function createFormProjectHandler(
  getEngine: () => SessionEngine | undefined,
): (request: FormProjectRequest) => Promise<FormProjectReply> {
  // The frame's locale can change with `elements.update`; one catalog view per tag.
  const labelsByLocale = new Map<string, FormMessages>();
  const labelsFor = (locale: string): FormMessages => {
    const known = labelsByLocale.get(locale);
    if (known) return known;
    const created = createFormLabels(locale);
    labelsByLocale.set(locale, created);
    return created;
  };

  return async ({ mode, country, locale }) => {
    const labels = labelsFor(locale);
    const messages = {
      field_required: labels.error("field_required"),
      field_invalid: labels.error("field_invalid"),
    };
    const engine = getEngine();
    // Before session.init the frame gets an incomplete, empty form and retries on its own schedule.
    if (!engine) {
      return {
        schema: {
          version: 1,
          paymentMethodType: "card",
          requiresSecureCardFields: true,
          complete: false,
          fields: [],
        },
        defaults: markSensitive({}),
        messages,
      };
    }
    const projection = await engine.formProjection({
      mode,
      ...(country !== undefined && { country: revealSensitive(country) }),
    });
    return {
      schema: localizeProjectionSchema(projection.schema, labels),
      defaults: projection.defaults,
      messages,
    };
  };
}

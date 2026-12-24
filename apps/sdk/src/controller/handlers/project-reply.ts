// What both form.project handlers share: the reply shape, the empty reply before session.init, and the engine call with its labels.
// SECURITY: the reply holds the customer's prefill (`defaults`, Sensitive) and travels on a sibling link only; nothing here is logged.
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import {
  localizeProjectionSchema,
  type FormProjectionRequest,
  type ProjectedSchema,
  type SessionEngine,
} from "@openpurchase/core/session";

import { createFormLabels, type FormMessages } from "../messages/form-labels.js";

export interface FormProjectReply {
  schema: ProjectedSchema;
  defaults: Sensitive<Readonly<Record<string, string>>>;
  messages: { field_required: string; field_invalid: string };
}

export type GetEngine = () => SessionEngine | undefined;

// The frame's locale can change with `elements.update`; one catalog view per tag.
export function createLabelsByLocale(): (locale: string) => FormMessages {
  const labelsByLocale = new Map<string, FormMessages>();
  return (locale) => {
    const known = labelsByLocale.get(locale);
    if (known) return known;
    const created = createFormLabels(locale);
    labelsByLocale.set(locale, created);
    return created;
  };
}

// Before session.init the frame gets an incomplete, empty form and retries on its own schedule.
export function emptyReply(
  paymentMethodType: string,
  hasCardFields: boolean,
  messages: FormProjectReply["messages"],
): FormProjectReply {
  return {
    schema: {
      version: 1,
      paymentMethodType,
      requiresCardFields: hasCardFields,
      complete: false,
      fields: [],
    },
    defaults: markSensitive({}),
    messages,
  };
}

interface ReplyOptions {
  labels: FormMessages;
  messages: FormProjectReply["messages"];
  /** Whether another element renders this id. */
  isClaimed?: (id: string) => boolean;
}

export async function project(
  engine: SessionEngine,
  request: FormProjectionRequest,
  { labels, messages, isClaimed = () => false }: ReplyOptions,
): Promise<FormProjectReply> {
  const projection = await engine.formProjection(request);
  const schema = localizeProjectionSchema(projection.schema, labels);
  // An id another element renders is left to it, so nothing is asked twice (ADR-044).
  const defaults = Object.entries(revealSensitive(projection.defaults)).filter(
    ([id]) => !isClaimed(id),
  );
  return {
    schema: { ...schema, fields: schema.fields.filter((field) => !isClaimed(field.id)) },
    defaults: markSensitive(Object.fromEntries(defaults)),
    messages,
  };
}

export const messagesOf = (labels: FormMessages): FormProjectReply["messages"] => ({
  field_required: labels.error("field_required"),
  field_invalid: labels.error("field_invalid"),
});

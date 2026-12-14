// Sibling-link handlers for form.project: the fields the address frame renders (billing) and the fields of one payment method
// the payment frame renders, with labels in the frame's locale.
// SECURITY: the reply holds the customer's prefill (`defaults`, Sensitive) and travels on a sibling link only; nothing here is logged.
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import {
  localizeProjectionSchema,
  type FormProjectionRequest,
  type ProjectedSchema,
  type SessionEngine,
} from "@openpurchase/core/session";

import { createFormLabels, type FormMessages } from "../messages/form-labels.js";

interface BillingProjectRequest {
  mode: "billing";
  country?: Sensitive<string> | undefined;
  locale: string;
}

interface MethodProjectRequest {
  category: string;
  type: string;
  country?: Sensitive<string> | undefined;
  locale: string;
}

interface FormProjectReply {
  schema: ProjectedSchema;
  defaults: Sensitive<Readonly<Record<string, string>>>;
  messages: { field_required: string; field_invalid: string };
}

type GetEngine = () => SessionEngine | undefined;

// The frame's locale can change with `elements.update`; one catalog view per tag.
function createLabelsByLocale(): (locale: string) => FormMessages {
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
function emptyReply(
  paymentMethodType: string,
  requiresSecureCardFields: boolean,
  messages: FormProjectReply["messages"],
): FormProjectReply {
  return {
    schema: {
      version: 1,
      paymentMethodType,
      requiresSecureCardFields,
      complete: false,
      fields: [],
    },
    defaults: markSensitive({}),
    messages,
  };
}

async function project(
  engine: SessionEngine,
  request: FormProjectionRequest,
  labels: FormMessages,
  messages: FormProjectReply["messages"],
  isClaimed: (id: string) => boolean = () => false,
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

const messagesOf = (labels: FormMessages): FormProjectReply["messages"] => ({
  field_required: labels.error("field_required"),
  field_invalid: labels.error("field_invalid"),
});

/** The address frame's projection. `onProjected` gets the ids it will render, so the payment frame can leave them out. */
export function createFormProjectHandler(
  getEngine: GetEngine,
  onProjected: (ids: readonly string[]) => void = () => undefined,
): (request: BillingProjectRequest) => Promise<FormProjectReply> {
  const labelsFor = createLabelsByLocale();
  return async ({ mode, country, locale }) => {
    const labels = labelsFor(locale);
    const messages = messagesOf(labels);
    const engine = getEngine();
    if (!engine) return emptyReply("card", true, messages);
    const reply = await project(
      engine,
      { mode, ...(country !== undefined && { country: revealSensitive(country) }) },
      labels,
      messages,
    );
    onProjected(reply.schema.fields.map((field) => field.id));
    return reply;
  };
}

/** The payment frame's projection of one method's form, without the ids the address element claims. */
export function createMethodProjectHandler(
  getEngine: GetEngine,
  claimedIds: () => ReadonlySet<string>,
): (request: MethodProjectRequest) => Promise<FormProjectReply> {
  const labelsFor = createLabelsByLocale();
  return async ({ category, type, country, locale }) => {
    const labels = labelsFor(locale);
    const messages = messagesOf(labels);
    const engine = getEngine();
    if (!engine) return emptyReply(type, false, messages);
    const claimed = claimedIds();
    return project(
      engine,
      {
        mode: "method",
        category,
        type,
        ...(country !== undefined && { country: revealSensitive(country) }),
      },
      labels,
      messages,
      (id) => claimed.has(id),
    );
  };
}

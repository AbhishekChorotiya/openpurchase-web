// Sibling-link handler for form.project: the fields the address frame renders (billing), with labels in the frame's locale.
import { revealSensitive, type Sensitive } from "@openpurchase/core/lib";

import {
  createLabelsByLocale,
  emptyReply,
  type FormProjectReply,
  type GetEngine,
  messagesOf,
  project,
} from "./project-reply.js";

interface BillingProjectRequest {
  mode: "billing";
  country?: Sensitive<string> | undefined;
  locale: string;
}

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

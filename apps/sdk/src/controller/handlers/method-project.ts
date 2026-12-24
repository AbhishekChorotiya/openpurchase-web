// Sibling-link handler for form.project from the payment frame: the fields of one payment method, with labels in the frame's locale.
import { revealSensitive, type Sensitive } from "@openpurchase/core/lib";

import {
  createLabelsByLocale,
  emptyReply,
  type FormProjectReply,
  type GetEngine,
  messagesOf,
  project,
} from "./project-reply.js";

interface MethodProjectRequest {
  category: string;
  type: string;
  country?: Sensitive<string> | undefined;
  locale: string;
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
      { labels, messages, isClaimed: (id) => claimed.has(id) },
    );
  };
}

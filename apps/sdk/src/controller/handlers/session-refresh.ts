// Host-link handler for session.refresh: reloads the session's lists (of either kind) and answers with an error value, if any.
import type { OpError } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";

import { requireEngine } from "./require-engine.js";

export function createSessionRefreshHandler(
  getEngine: () => Pick<SessionEngine, "refresh"> | undefined,
): () => Promise<{ error?: OpError }> {
  return () => {
    return requireEngine(getEngine, "session.refresh").refresh();
  };
}

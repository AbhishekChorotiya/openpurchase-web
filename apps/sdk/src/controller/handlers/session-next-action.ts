// Host-link handler for session.nextAction: continues a payment the merchant's server confirmed and returns the public result.
import type { ConfirmResult } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";

import { requireEngine } from "./require-engine.js";

export function createSessionNextActionHandler(
  getEngine: () => SessionEngine | undefined,
  onSettled: () => void,
): () => Promise<ConfirmResult> {
  return async () => {
    const engine = requireEngine(getEngine, "session.nextAction");
    // A start the session would refuse answers with its own refusal and must not release the overlay of the flow in the way.
    if (engine.wallets.startRefusal("confirm") !== undefined) return engine.handleNextAction();
    try {
      return await engine.handleNextAction();
    } finally {
      onSettled();
    }
  };
}

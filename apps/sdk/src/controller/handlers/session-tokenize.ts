// Host-link handler for session.tokenize: stores the card in the mounted card elements and returns the public result.
import type { TokenizeParams, TokenizeResult } from "@openpurchase/core/public";
import type { TokenizationEngine } from "@openpurchase/core/session";

import { requireEngine } from "./require-engine.js";

export function createSessionTokenizeHandler(
  getEngine: () => TokenizationEngine | undefined,
): (request: Pick<TokenizeParams, "consent">) => Promise<TokenizeResult> {
  return (request) => requireEngine(getEngine, "session.tokenize").tokenize(request);
}

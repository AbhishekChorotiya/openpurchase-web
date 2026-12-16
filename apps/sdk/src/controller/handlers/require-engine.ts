// Host-link handlers that need the engine fail the same way before `session.init`.
import { IntegrationError } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";

export function requireEngine(
  getEngine: () => SessionEngine | undefined,
  caller: "session.confirm" | "wallet.resume" | "session.refresh" | "form.schema" | "form.validate",
): SessionEngine {
  const engine = getEngine();
  if (!engine) {
    throw new IntegrationError("invalid_option", `${caller} needs session.init first.`);
  }
  return engine;
}

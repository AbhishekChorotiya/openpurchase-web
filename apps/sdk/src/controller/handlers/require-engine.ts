// Host-link handlers that need the engine fail the same way before `session.init`.
import { IntegrationError } from "@openpurchase/core/public";

export function requireEngine<TEngine>(
  getEngine: () => TEngine | undefined,
  caller:
    | "session.confirm"
    | "session.nextAction"
    | "session.tokenize"
    | "wallet.resume"
    | "session.refresh"
    | "form.schema"
    | "form.validate",
): TEngine {
  const engine = getEngine();
  if (!engine) {
    throw new IntegrationError("invalid_option", `${caller} needs session.init first.`);
  }
  return engine;
}

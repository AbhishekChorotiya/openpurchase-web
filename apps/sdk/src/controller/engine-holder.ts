// Holds the engine of this frame, which exists only after `session.init` (or `session.initMethod`) succeeded. The tag names
// the kind of session, so a handler that needs a payment engine cannot be handed a tokenization engine, nor the reverse.
import type { SessionState } from "@openpurchase/core/public";
import type { SessionEngine, TokenizationEngine } from "@openpurchase/core/session";

type HeldEngine =
  { kind: "payment"; engine: SessionEngine } | { kind: "tokenization"; engine: TokenizationEngine };

export interface EngineHolder {
  /** The payment engine; undefined before `session.init`, and for any other kind of session. */
  get: () => SessionEngine | undefined;
  /** The tokenization engine; undefined before `session.initMethod`, and for any other kind of session. */
  getTokenization: () => TokenizationEngine | undefined;
  /** Whichever engine the frame holds, for what both kinds do the same way. */
  getAny: () => SessionEngine | TokenizationEngine | undefined;
  /** What either kind shows its element frames: the session's id and state. */
  view: () => { id: string; state: SessionState } | undefined;
  set: (held: HeldEngine) => void;
}

export function createEngineHolder(): EngineHolder {
  let held: HeldEngine | undefined;
  return {
    get: () => (held?.kind === "payment" ? held.engine : undefined),
    getTokenization: () => (held?.kind === "tokenization" ? held.engine : undefined),
    getAny: () => held?.engine,
    view: () => held?.engine.snapshot.getState(),
    set(next) {
      held = next;
    },
  };
}

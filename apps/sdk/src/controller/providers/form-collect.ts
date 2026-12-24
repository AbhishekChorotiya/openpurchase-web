// Asks the address frames (the form frames) for the customer's entries at confirm, and shows the engine's refusals in them.
// SECURITY: the entries are customer data on a sibling link; they are revealed once here, merged and sealed again for the engine. Nothing is logged.
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import type { FormError } from "@openpurchase/core/forms";

import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { FrameRegistry } from "../registry/frame-registry.js";

// The frame waits once for a pending country change or a projection in flight (3 s), then validates, before it answers.
const COLLECT_TIMEOUT_MS = 5000;
const ERRORS_TIMEOUT_MS = 2000;

export type CollectedForm =
  /**
   * The entries of every answering frame (every rendered id, blank for one the customer emptied) and the ids the customer
   * changed. A frame that was closed or destroyed contributes none, so the engine's own check decides.
   */
  | {
      readonly kind: "values";
      readonly values: Sensitive<Readonly<Record<string, string>>>;
      readonly edited: readonly string[];
    }
  /** A live frame did not answer (timed out, failed or was not ready): its entries are unknown, so the payment must not go on. */
  | { readonly kind: "unavailable"; readonly frameId: string }
  /** A frame refused its own entries and already shows why. */
  | { readonly kind: "errors"; readonly errors: readonly FormError[]; readonly frameId: string };

export interface FormCollect {
  /** Undefined when no address frame is linked. Without `validate` (a saved card) the frames only return their entries. */
  collect(request: { validate: boolean }): Promise<CollectedForm | undefined>;
  /** Shows the errors in every linked frame, then returns the frame to focus (the first one asked). */
  showErrors(
    errors: readonly FormError[],
    messageOf: (code: FormError["code"]) => string,
  ): Promise<string | undefined>;
}

export function createFormCollect(options: {
  registry: FrameRegistry;
  nextId: () => string;
}): FormCollect {
  const { registry, nextId } = options;
  return {
    async collect({ validate }) {
      const frames = registry.linkedForms();
      if (frames.length === 0) return undefined;
      const settled = await Promise.allSettled(
        frames.map(({ link }) =>
          link.request(
            "form.collect",
            { flowId: nextId(), validate },
            { timeoutMs: COLLECT_TIMEOUT_MS },
          ),
        ),
      );
      let values: Record<string, string> = {};
      const edited: string[] = [];
      // A frame that reloaded while it was asked has a new link: what its old document held is unknown, not empty.
      const current = registry.linkedForms();
      const isReplaced = ({ frameId, link }: (typeof frames)[number]): boolean =>
        current.some((other) => other.frameId === frameId && other.link !== link);
      for (const [index, outcome] of settled.entries()) {
        const frame = frames[index];
        if (frame === undefined) continue;
        if (outcome.status === "rejected") {
          // A closed (destroyed) frame has nothing to give. A live one that timed out or failed is not the same as an empty one; the cause is dropped.
          const isClosed =
            outcome.reason instanceof RpcError && outcome.reason.code === "rpc_closed";
          if (isClosed && !isReplaced(frame)) continue;
          return { kind: "unavailable", frameId: frame.frameId };
        }
        const answer = outcome.value;
        if ("errors" in answer) {
          return { kind: "errors", errors: answer.errors, frameId: frame.frameId };
        }
        if ("notReady" in answer) return { kind: "unavailable", frameId: frame.frameId };
        values = { ...values, ...revealSensitive(answer.values) };
        edited.push(...answer.edited);
      }
      return { kind: "values", values: markSensitive(values), edited };
    },

    async showErrors(errors, messageOf) {
      const frames = registry.linkedForms();
      const shown = errors.map(({ field, code }) => ({ field, code, message: messageOf(code) }));
      // A request, so every frame has applied the errors before the loader's focus arrives.
      await Promise.allSettled(
        frames.map(({ link }) =>
          link.request("form.errors", { errors: shown }, { timeoutMs: ERRORS_TIMEOUT_MS }),
        ),
      );
      return frames[0]?.frameId;
    },
  };
}

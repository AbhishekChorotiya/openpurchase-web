// SecureInputProvider backed by the element iframes: asks each frame for the parts it renders over its sibling link.
import { toOpError } from "@openpurchase/core/api";
import { err, markSensitive, ok, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import { IntegrationError, type OpError, type OpErrorCode } from "@openpurchase/core/public";
import type {
  CardDetails,
  CollectRequest,
  FieldErrors,
  SecureInputProvider,
  SecurePart,
  SecureParts,
} from "@openpurchase/core/session";

import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { FrameRegistry, LinkedFrame } from "../registry/frame-registry.js";

// Collecting only validates and reads the element's state, so a slow answer means a broken frame.
const COLLECT_TIMEOUT_MS = 5000;

// The order the customer sees the fields; also the order errors are merged in.
const PART_ORDER: readonly SecurePart[] = ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"];

const PARTS_BY_TYPE = {
  card: ["cardNumber", "cardExpiry", "cardCvc"],
  cardNumber: ["cardNumber"],
  cardExpiry: ["cardExpiry"],
  cardCvc: ["cardCvc"],
  cardholderName: ["cardholderName"],
} as const satisfies Record<LinkedFrame["type"], readonly SecurePart[]>;

type Answer =
  | { readonly kind: "parts"; readonly parts: SecureParts }
  | { readonly kind: "errors"; readonly errors: FieldErrors }
  | { readonly kind: "unusable" };

export function createElementSecureInput(options: {
  registry: FrameRegistry;
  nextId: () => string;
  messages: (code: OpErrorCode) => string;
  /** Called with the first invalid frame so the loader can focus it. */
  onInvalid: (frameId: string) => void;
  timeoutMs?: number;
}): SecureInputProvider {
  const { registry, messages, onInvalid, timeoutMs = COLLECT_TIMEOUT_MS } = options;
  const internalError = () => toOpError("internal_error", messages, { isRetryable: true });

  // One request per frame, all started together, so one timeout is the deadline for the whole fan-out.
  const requestAnswers = async (asks: readonly Ask[]): Promise<Answer[] | OpError> => {
    const settled = await Promise.allSettled(
      asks.map(({ frame, parts }) =>
        frame.link.request(
          "secure_input.collect",
          { flowId: options.nextId(), parts: [...parts] },
          { timeoutMs },
        ),
      ),
    );

    const answers: Answer[] = [];
    for (const [index, outcome] of settled.entries()) {
      if (outcome.status === "rejected") {
        // SECURITY: the cause is dropped; nothing from the element's side reaches the result.
        if (outcome.reason instanceof RpcError) return internalError();
        throw outcome.reason;
      }
      const ask = asks[index];
      if (ask === undefined) return internalError();
      answers.push(toAnswer(ask, outcome.value));
    }
    return answers;
  };

  return {
    async collect(request) {
      const asks = planAsks(registry.linked(), request);
      const answers = await requestAnswers(asks);
      if (!Array.isArray(answers)) return err(answers);
      if (answers.some((answer) => answer.kind === "unusable")) return err(internalError());

      const errors = mergeFieldErrors(answers);
      if (errors.length > 0) {
        // SECURITY: no half card; parts already received are dropped here by returning only the errors.
        const first = errors[0];
        const owner = asks.find((ask) => first !== undefined && ask.parts.includes(first.field));
        if (owner !== undefined) onInvalid(owner.frame.frameId);
        return err(errors);
      }

      const collected = mergeParts(answers);
      const isComplete = request.required.every((part) => collected[part] !== undefined);
      return isComplete ? ok(markSensitive<SecureParts>(collected)) : err(internalError());
    },
  };
}

// The field errors of every answer, in the order the customer sees the fields.
function mergeFieldErrors(answers: readonly Answer[]): FieldErrors {
  const errors = answers.flatMap((answer) => (answer.kind === "errors" ? answer.errors : []));
  return [...errors].sort((a, b) => PART_ORDER.indexOf(a.field) - PART_ORDER.indexOf(b.field));
}

function mergeParts(answers: readonly Answer[]): SecureParts {
  let collected: SecureParts = {};
  for (const answer of answers) {
    if (answer.kind === "parts") collected = { ...collected, ...answer.parts };
  }
  return collected;
}

interface Ask {
  readonly frame: LinkedFrame;
  readonly parts: readonly SecurePart[];
}

// Decides which frame answers which part. Throws when the mounted set cannot answer the required parts.
function planAsks(frames: readonly LinkedFrame[], request: CollectRequest): Ask[] {
  const savedCvc = request.bindings?.cardCvc;
  return savedCvc !== undefined
    ? planSavedCvcAsk(frames, savedCvc)
    : planNewCardAsks(frames, request);
}

function planSavedCvcAsk(frames: readonly LinkedFrame[], savedCvc: string): Ask[] {
  // SECURITY: the ref is a frame id the controller already checked; a frame that is gone cannot answer.
  const frame = frames.find((candidate) => candidate.frameId === savedCvc);
  if (frame === undefined) {
    throw new IntegrationError(
      "required_field_missing",
      "confirm(): mount the security code element first.",
    );
  }
  return [{ frame, parts: ["cardCvc"] }];
}

function planNewCardAsks(frames: readonly LinkedFrame[], request: CollectRequest): Ask[] {
  // A saved-card security code field never answers for a new card.
  const newCardFrames = frames.filter((frame) => !frame.isSavedCvc);
  if (newCardFrames.length === 0) {
    throw new IntegrationError(
      "unknown_payment_method",
      "confirm(): mount the card element first.",
    );
  }
  const byFrame = new Map<LinkedFrame, SecurePart[]>();
  const wanted = (part: SecurePart): boolean =>
    request.required.includes(part) || request.optional.includes(part);
  for (const part of PART_ORDER) {
    if (!wanted(part)) continue;
    const owner = newCardFrames.find((frame) => canAnswer(frame, part));
    if (owner === undefined) {
      if (request.required.includes(part)) {
        throw new IntegrationError(
          "required_field_missing",
          `confirm(): mount the ${part} element first.`,
        );
      }
      continue;
    }
    byFrame.set(owner, [...(byFrame.get(owner) ?? []), part]);
  }
  return [...byFrame].map(([frame, parts]) => ({ frame, parts }));
}

const canAnswer = (frame: LinkedFrame, part: SecurePart): boolean =>
  (PARTS_BY_TYPE[frame.type] as readonly SecurePart[]).includes(part);

type CollectResponse =
  | { readonly card: Sensitive<CardDetails> }
  | { readonly parts: Sensitive<SecureParts> }
  | { readonly fieldErrors: FieldErrors };

// SECURITY: a frame may answer only the parts it was asked for, in the shape its announced type allows.
function toAnswer(ask: Ask, response: CollectResponse): Answer {
  if ("fieldErrors" in response) {
    const isOwned = response.fieldErrors.every((error) => ask.parts.includes(error.field));
    return response.fieldErrors.length > 0 && isOwned
      ? { kind: "errors", errors: response.fieldErrors }
      : { kind: "unusable" };
  }
  if ("card" in response) {
    if (ask.frame.type !== "card") return { kind: "unusable" };
    const card = revealSensitive(response.card);
    return {
      kind: "parts",
      parts: {
        cardNumber: card.number,
        cardExpiry: { month: card.expiryMonth, year: card.expiryYear },
        cardCvc: card.cvc,
      },
    };
  }
  if (ask.frame.type === "card") return { kind: "unusable" };
  const parts = revealSensitive(response.parts);
  const isExact =
    Object.keys(parts).length === ask.parts.length && ask.parts.every((part) => part in parts);
  return isExact ? { kind: "parts", parts } : { kind: "unusable" };
}

// SecureInputProvider backed by the element iframes: asks each frame for the parts it renders over its sibling link.
// A payment frame answers for the selection it is frozen with, and for that one only.
import { toOpError } from "@openpurchase/core/api";
import { err, markSensitive, ok, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import { IntegrationError, type OpError, type OpErrorCode } from "@openpurchase/core/public";
import type { CardDetails } from "@openpurchase/core/domain";
import type {
  CollectRequest,
  FieldErrors,
  SecureInputProvider,
  CardPart,
  CardParts,
} from "@openpurchase/core/ports";

import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { FrameRegistry, LinkedFrame, LinkedPaymentFrame } from "../registry/frame-registry.js";
import type { PaymentFrameSelection, SelectionContext } from "../state/selection-context.js";

// Collecting only validates and reads the element's state, so a slow answer means a broken frame.
const COLLECT_TIMEOUT_MS = 5000;

// The order the customer sees the fields; also the order errors are merged in.
const PART_ORDER: readonly CardPart[] = ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"];

const PARTS_BY_TYPE = {
  card: ["cardNumber", "cardExpiry", "cardCvc"],
  cardNumber: ["cardNumber"],
  cardExpiry: ["cardExpiry"],
  cardCvc: ["cardCvc"],
  cardholderName: ["cardholderName"],
} as const satisfies Record<LinkedFrame["type"], readonly CardPart[]>;

// The card inputs of the payment frame's card panel; it has no cardholder name input.
const PAYMENT_FRAME_PARTS: readonly CardPart[] = ["cardNumber", "cardExpiry", "cardCvc"];

type Answer =
  | { readonly kind: "parts"; readonly parts: CardParts }
  | { readonly kind: "errors"; readonly errors: FieldErrors }
  | { readonly kind: "unusable" };

export function createElementSecureInput(options: {
  registry: FrameRegistry;
  /** The selection a payment frame is frozen with, while a confirm runs. */
  selections: SelectionContext;
  nextId: () => string;
  messages: (code: OpErrorCode) => string;
  /** Called with the first invalid frame so the loader can focus it. */
  onInvalid: (frameId: string) => void;
  timeoutMs?: number;
}): SecureInputProvider {
  const { registry, selections, messages, onInvalid, timeoutMs = COLLECT_TIMEOUT_MS } = options;
  const internalError = () => toOpError("internal_error", messages, { isRetryable: true });

  // One request per frame, all started together, so one timeout is the deadline for the whole fan-out.
  const requestAnswers = async (asks: readonly Ask[]): Promise<Answer[] | OpError> => {
    const settled = await Promise.allSettled(
      asks.map(({ frame, parts }) =>
        frame.ask({ flowId: options.nextId(), parts: [...parts] }, timeoutMs),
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
      const asks = planAsks(registry, selections.current(), request);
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
      return isComplete ? ok(markSensitive<CardParts>(collected)) : err(internalError());
    },
  };
}

// The field errors of every answer, in the order the customer sees the fields.
function mergeFieldErrors(answers: readonly Answer[]): FieldErrors {
  const errors = answers.flatMap((answer) => (answer.kind === "errors" ? answer.errors : []));
  return [...errors].sort((a, b) => PART_ORDER.indexOf(a.field) - PART_ORDER.indexOf(b.field));
}

function mergeParts(answers: readonly Answer[]): CardParts {
  let collected: CardParts = {};
  for (const answer of answers) {
    if (answer.kind === "parts") collected = { ...collected, ...answer.parts };
  }
  return collected;
}

// What a frame is asked over its link: the card frames and the payment frame (which also carries the selection) differ only in that.
interface AskFrame {
  readonly frameId: string;
  readonly type: LinkedFrame["type"] | "payment";
  readonly isSavedCvc: boolean;
  readonly ask: (
    payload: { flowId: string; parts: CardPart[] },
    timeoutMs: number,
  ) => Promise<CollectResponse>;
}

interface Ask {
  readonly frame: AskFrame;
  readonly parts: readonly CardPart[];
}

const toAskFrame = (frame: LinkedFrame): AskFrame => ({
  frameId: frame.frameId,
  type: frame.type,
  isSavedCvc: frame.isSavedCvc,
  ask: (payload, timeoutMs) => frame.link.request("secure_input.collect", payload, { timeoutMs }),
});

const toPaymentAskFrame = (
  { frameId, link }: LinkedPaymentFrame,
  selection: SelectionKey,
): AskFrame => ({
  frameId,
  type: "payment",
  isSavedCvc: false,
  ask: (payload, timeoutMs) =>
    link.request("secure_input.collect", { ...payload, selection }, { timeoutMs }),
});

// Decides which frame answers which part. Throws when the mounted set cannot answer the required parts.
function planAsks(
  registry: FrameRegistry,
  selected: PaymentFrameSelection | undefined,
  request: CollectRequest,
): Ask[] {
  // The payment frame owns the parts of the selection it froze; no card frame is asked then.
  const payment = registry.linkedPayments().find((frame) => frame.frameId === selected?.frameId);
  if (selected !== undefined) {
    if (payment === undefined) {
      throw new IntegrationError(
        "required_field_missing",
        "confirm(): mount the payment element first.",
      );
    }
    return planPaymentAsks(toPaymentAskFrame(payment, selected.key), selected.key, request);
  }
  const frames = registry.linked().map(toAskFrame);
  const savedCvc = request.bindings?.cardCvc;
  return savedCvc !== undefined
    ? planSavedCvcAsk(frames, savedCvc)
    : planNewCardAsks(frames, request);
}

// A saved card needs only its security code; a new card, every part the request names that the card panel renders.
function planPaymentAsks(frame: AskFrame, key: SelectionKey, request: CollectRequest): Ask[] {
  if (key.kind === "saved") return [{ frame, parts: ["cardCvc"] }];
  const wanted = PART_ORDER.filter(
    (part) => request.required.includes(part) || request.optional.includes(part),
  );
  const missing = request.required.find((part) => !canAnswer(frame, part));
  if (missing !== undefined) {
    throw new IntegrationError(
      "required_field_missing",
      `confirm(): the payment element has no ${missing} field.`,
    );
  }
  return [{ frame, parts: wanted.filter((part) => canAnswer(frame, part)) }];
}

function planSavedCvcAsk(frames: readonly AskFrame[], savedCvc: string): Ask[] {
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

function planNewCardAsks(frames: readonly AskFrame[], request: CollectRequest): Ask[] {
  // A saved-card security code field never answers for a new card.
  const newCardFrames = frames.filter((frame) => !frame.isSavedCvc);
  if (newCardFrames.length === 0) {
    throw new IntegrationError(
      "unknown_payment_method",
      "confirm(): mount the card element first.",
    );
  }
  const byFrame = new Map<AskFrame, CardPart[]>();
  const wanted = (part: CardPart): boolean =>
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

function canAnswer(frame: AskFrame, part: CardPart): boolean {
  const answered: readonly CardPart[] =
    frame.type === "payment" ? PAYMENT_FRAME_PARTS : PARTS_BY_TYPE[frame.type];
  return answered.includes(part);
}

type CollectResponse =
  | { readonly card: Sensitive<CardDetails> }
  | { readonly parts: Sensitive<CardParts> }
  | { readonly fieldErrors: FieldErrors }
  // A payment frame frozen with another selection (or none) speaks for nothing.
  | { readonly notReady: true };

// SECURITY: a frame may answer only the parts it was asked for, in the shape its announced type allows.
function toAnswer(ask: Ask, response: CollectResponse): Answer {
  if ("notReady" in response) return { kind: "unusable" };
  if ("fieldErrors" in response) {
    const isOwned = response.fieldErrors.every((error) => ask.parts.includes(error.field));
    return response.fieldErrors.length > 0 && isOwned
      ? { kind: "errors", errors: response.fieldErrors }
      : { kind: "unusable" };
  }
  // The combined card element (alone or as the payment frame's card panel) answers a whole card; every other asker answers parts.
  const isCardAsk =
    ask.frame.type === "card" || (ask.frame.type === "payment" && ask.parts.includes("cardNumber"));
  if ("card" in response) {
    if (!isCardAsk) return { kind: "unusable" };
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
  if (isCardAsk) return { kind: "unusable" };
  const parts = revealSensitive(response.parts);
  const isExact =
    Object.keys(parts).length === ask.parts.length && ask.parts.every((part) => part in parts);
  return isExact ? { kind: "parts", parts } : { kind: "unusable" };
}

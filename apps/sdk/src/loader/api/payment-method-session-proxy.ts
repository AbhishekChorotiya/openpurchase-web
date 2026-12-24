// Builds the PaymentMethodSession proxy: starts a controller frame and mirrors its snapshots locally.
import {
  type ElementsOptions,
  IntegrationError,
  type OpError,
  type PaymentMethodSession,
  type PaymentMethodSessionOptions,
  type PaymentMethodSessionSnapshot,
  type SessionState,
  type TokenizationElements,
  type TokenizeParams,
  type TokenizeResult,
} from "@openpurchase/core/public";

import { createElementFrame } from "../frames/create-element-frame.js";
import { createElements } from "./elements.js";
import {
  isNoAnswerError,
  isUnreadableAnswer,
  toErrorResult,
  toPublicError,
} from "./controller-errors.js";
import { createEmitter, type Emitters, listen } from "./emitter.js";
import { SESSION_INIT_TIMEOUT_MS, startSession } from "./start-session.js";

// Longer than the engine's flow deadline (100 s) plus the one read that settles a lost answer.
const TOKENIZE_TIMEOUT_MS = 120_000;

export async function initPaymentMethodSession(
  // `locale` goes to the backend; `requestedLocale` is the merchant's own choice, which the UI resolves itself.
  page: {
    publishableKey: string;
    apiBaseUrl: string;
    locale: string;
    requestedLocale?: string | undefined;
  },
  options: PaymentMethodSessionOptions,
): Promise<PaymentMethodSession> {
  const { sdkAuthorization, signal } = options;
  // Also checked by core; failing here saves creating a frame for an obvious mistake.
  if (typeof sdkAuthorization !== "string") {
    throw new IntegrationError(
      "invalid_credential",
      "initPaymentMethodSession(): pass `sdkAuthorization`.",
    );
  }
  const base = await startSession(page, { sdkAuthorization }, signal, {
    init: (controller, payload, request) =>
      controller.request("session.initMethod", payload, request),
    listen: (controller, listener) => controller.on("session.methodSnapshot", listener),
  });
  const { link, controllerId, presentation, subscribers, snapshot, isDestroyed, destroy, onLost } =
    base;
  const expire = createEmitter<undefined>();
  const emitters: Emitters<{ expire: undefined }> = { expire };
  // Sent after the snapshot that carries the change, so the mirror is current.
  link.on("session.event", () => {
    if (!isDestroyed()) expire.emit(undefined);
  });
  const elements = createElements({
    controller: link,
    controllerId,
    createFrame: createElementFrame,
    presentation,
  });
  link.on("frame.focus", ({ frameId }) => {
    elements.focusFrame(frameId);
  });
  const assertLive = (name: string): void => {
    if (isDestroyed()) {
      throw new IntegrationError("session_destroyed", `${name}(): the session was destroyed.`);
    }
  };

  const session: PaymentMethodSession = {
    get id(): string {
      return snapshot().id;
    },
    get state(): SessionState {
      return snapshot().state;
    },
    elements(elementsOptions?: ElementsOptions): TokenizationElements {
      // A bare call never resets what an earlier `elements({ appearance })` set.
      if (elementsOptions !== undefined) elements.update(elementsOptions);
      return elements;
    },
    async tokenize(params?: TokenizeParams): Promise<TokenizeResult> {
      assertLive("tokenize");
      // A JS caller may pass anything.
      const consent: unknown = params?.consent;
      // SECURITY: consent is the merchant's explicit word and nothing else counts as it (ADR-066).
      if (consent !== undefined && consent !== "accepted") {
        throw new IntegrationError("invalid_option", "tokenize(): `consent` must be 'accepted'.");
      }
      try {
        // The signal only stops this wait; it is never sent to the controller.
        return await link.request("session.tokenize", consent === "accepted" ? { consent } : {}, {
          signal: params?.signal,
          timeoutMs: TOKENIZE_TIMEOUT_MS,
        });
      } catch (error) {
        // The card may have been stored (no answer, or one the loader cannot read): say so rather than suggest trying again.
        if (isNoAnswerError(error) || isUnreadableAnswer(error))
          return { error: outcomeUnknownError() };
        throw toPublicError(error);
      }
    },
    async refresh(refreshOptions): Promise<{ error?: OpError }> {
      assertLive("refresh");
      try {
        return await link.request(
          "session.refresh",
          {},
          { signal: refreshOptions?.signal, timeoutMs: SESSION_INIT_TIMEOUT_MS },
        );
      } catch (error) {
        // A frame that did not answer is a failed refresh, not a broken integration.
        return toErrorResult(error);
      }
    },
    // Wrapped: the listener gets no arguments, as `useSyncExternalStore` expects.
    subscribe: (listener) =>
      subscribers.add(() => {
        listener();
      }),
    getSnapshot: (): PaymentMethodSessionSnapshot => snapshot(),
    on: (type, listener) => listen(emitters, type, listener),
    destroy() {
      if (isDestroyed()) return;
      try {
        destroy(() => {
          elements.destroy();
        });
      } finally {
        expire.clear();
      }
    },
  };
  onLost(() => {
    session.destroy();
  });
  return Object.freeze(session);
}

const outcomeUnknownError = (): OpError => ({
  type: "api_error",
  code: "payment_outcome_unknown",
  message: "We could not confirm whether the card was saved. Check it before trying again.",
  isRetryable: false,
});

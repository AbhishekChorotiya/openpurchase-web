// Builds the PaymentSession proxy: starts a controller frame and mirrors its snapshots locally.
import {
  type AvailablePaymentMethod,
  type ConfirmParams,
  type ConfirmResult,
  type Elements,
  type ElementsOptions,
  type OpError,
  IntegrationError,
  type PaymentMethodsChangeEvent,
  type PaymentSession,
  type PaymentSessionErrorEvent,
  type PaymentSessionOptions,
  type PaymentSessionSnapshot,
  type PaymentStatusChangeEvent,
  type PaymentSummary,
  type SavedPaymentMethod,
  type SessionState,
} from "@openpurchase/core/public";

import { createElementFrame } from "../frames/create-element-frame.js";
import { isNoAnswerError, toCallError, toErrorResult } from "./controller-errors.js";
import type { ControllerLink } from "./controller-link.js";
import { pickCredential } from "./pick-credential.js";
import { SESSION_INIT_TIMEOUT_MS, startSession } from "./start-session.js";
import { addListener, createEmitter, type Emitters } from "./emitter.js";
import { createElements } from "./elements.js";
import { frameIdOf } from "./field-element.js";
import { createFormCalls, pickFields, warnIgnoredFields } from "./form-calls.js";
import type { WalletsExtension } from "./wallets-extension.js";

// Longer than the controller's confirm worst case: the engine's 100 s deadline, which pauses while a 3DS challenge is
// shown, plus that challenge's 10 min inactivity cap, plus the reconcile after it.
const CONFIRM_TIMEOUT_MS = 12 * 60_000;
const HOLD_ENDED_MESSAGE = "The approval is no longer held. Ask the customer to pay again.";
const OUTCOME_UNKNOWN_MESSAGE =
  "We could not confirm the result of this payment. Do not pay again until it has been checked.";

// Snapshots are mirrored locally so property reads on the proxy stay synchronous.
interface SessionEvents {
  statuschange: PaymentStatusChangeEvent;
  expire: undefined;
  paymentmethodschange: PaymentMethodsChangeEvent;
  confirmresult: ConfirmResult;
  error: PaymentSessionErrorEvent;
}

export async function initPaymentSession(
  // `locale` goes to the backend; `requestedLocale` is the merchant's own choice, which the UI resolves itself.
  page: {
    publishableKey: string;
    apiBaseUrl: string;
    locale: string;
    requestedLocale?: string | undefined;
  },
  sessionOptions: PaymentSessionOptions,
  wallets: WalletsExtension,
): Promise<PaymentSession> {
  // Also checked by core; failing here saves creating a frame for an obvious mistake.
  const credential = pickCredential("initPaymentSession", sessionOptions);
  const base = await startSession(page, credential, sessionOptions.signal, {
    init: (controller, payload, options) => controller.request("session.init", payload, options),
    listen: (controller, listener) => controller.on("session.snapshot", listener),
  });
  const {
    link,
    controllerId,
    presentation,
    subscribers,
    snapshot,
    isDestroyed,
    withFlow,
    destroy: destroySession,
  } = base;
  const emitters: Emitters<SessionEvents> = {
    statuschange: createEmitter(),
    expire: createEmitter(),
    paymentmethodschange: createEmitter(),
    confirmresult: createEmitter(),
    error: createEmitter(),
  };
  // Dev only: the ids the merchant has rendered, to warn about `fields` ids that match none.
  const knownFieldIds = new Set<string>();
  relaySessionEvents(base, emitters);
  const elements = createElements({
    controller: link,
    controllerId: controllerId,
    createFrame: createElementFrame,
    presentation,
    payment: {
      wallets,
      paymentMethods: () => snapshot().paymentMethods,
      // Never throws: a hold that is gone is a retryable value, and a controller that did not answer may have charged.
      resumeHold: async (holdId) => {
        if (isDestroyed()) return heldEndedResult(snapshot().payment);
        try {
          return await link.request("wallet.resume", { holdId }, { timeoutMs: CONFIRM_TIMEOUT_MS });
        } catch {
          return outcomeUnknownResult(snapshot().payment);
        }
      },
    },
  });
  link.on("frame.focus", ({ frameId }) => {
    elements.focusFrame(frameId);
  });
  const assertLive = (name: string): void => {
    if (isDestroyed()) {
      throw new IntegrationError("session_destroyed", `${name}(): the session was destroyed.`);
    }
  };
  // One payment flow on the controller. The signal only stops this wait; it is never sent to the controller.
  const flowCall = async <T extends "session.confirm" | "session.nextAction">(
    name: string,
    type: T,
    payload: Parameters<typeof link.request<T>>[1],
    signal: AbortSignal | undefined,
  ): Promise<ConfirmResult> => {
    try {
      return await withFlow(() =>
        link.request(type, payload, { signal, timeoutMs: CONFIRM_TIMEOUT_MS }),
      );
    } catch (error) {
      // The payment may have gone through: say so rather than suggest paying again.
      if (isNoAnswerError(error)) return outcomeUnknownResult(snapshot().payment);
      throw toCallError(name, error);
    }
  };
  const subscribe = <K extends keyof SessionEvents>(
    type: K,
    listener: (data: SessionEvents[K]) => void,
  ): (() => void) => {
    if (!Object.hasOwn(emitters, type)) {
      throw new IntegrationError("invalid_option", "on(): unknown event type.");
    }
    if (typeof listener !== "function") {
      throw new IntegrationError("invalid_option", "on(): the listener must be a function.");
    }
    return addListener(emitters, type, listener);
  };

  const session: PaymentSession = {
    get id(): string {
      return snapshot().id;
    },
    get state(): SessionState {
      return snapshot().state;
    },
    get payment(): PaymentSummary {
      return snapshot().payment;
    },
    get paymentMethods(): readonly AvailablePaymentMethod[] {
      return snapshot().paymentMethods;
    },
    get savedPaymentMethods(): readonly SavedPaymentMethod[] {
      return snapshot().savedPaymentMethods;
    },
    elements(options?: ElementsOptions): Elements {
      // A bare call never resets what an earlier `elements({ appearance })` set.
      if (options !== undefined) elements.update(options);
      return elements;
    },
    async refresh(options): Promise<{ error?: OpError }> {
      assertLive("refresh");
      try {
        return await link.request(
          "session.refresh",
          {},
          { signal: options?.signal, timeoutMs: SESSION_INIT_TIMEOUT_MS },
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
    getSnapshot: snapshot,
    on: subscribe,
    ...createFormCalls(link, assertLive, knownFieldIds),
    async confirm(params?: ConfirmParams): Promise<ConfirmResult> {
      assertLive("confirm");
      const request = toConfirmRequest(params);
      if (__OP_ALLOW_LOCAL_API__ && request.fields)
        warnIgnoredFields(knownFieldIds, request.fields);
      return flowCall("confirm", "session.confirm", request, params?.signal);
    },
    async handleNextAction(options): Promise<ConfirmResult> {
      assertLive("handleNextAction");
      return flowCall("handleNextAction", "session.nextAction", {}, options?.signal);
    },
    destroy() {
      if (isDestroyed()) return;
      try {
        destroySession(() => {
          elements.destroy();
        });
      } finally {
        for (const emitter of Object.values(emitters)) emitter.clear();
      }
    },
  };
  return Object.freeze(session);
}

// What the relay of the controller's events reads.
interface SessionMirror {
  readonly link: ControllerLink;
  readonly snapshot: () => PaymentSessionSnapshot;
  readonly previous: () => PaymentSessionSnapshot;
  readonly isDestroyed: () => boolean;
}

// Relays what the controller reports to the merchant's listeners.
function relaySessionEvents(
  { link, isDestroyed, snapshot, previous }: SessionMirror,
  emitters: Emitters<SessionEvents>,
): void {
  // Sent after the snapshot that carries the change, so the mirror is current; the detail is read from it here.
  link.on("session.event", ({ type }) => {
    if (isDestroyed()) return;
    if (type === "statuschange") {
      emitters.statuschange.emit({
        status: snapshot().payment.status,
        previous: previous().payment.status,
      });
    } else if (type === "expire") {
      emitters.expire.emit(undefined);
    } else {
      emitters.paymentmethodschange.emit({
        paymentMethods: snapshot().paymentMethods,
        savedPaymentMethods: snapshot().savedPaymentMethods,
      });
    }
  });

  // A payment no merchant `confirm()` carries (an express wallet payment), and a failure no call can report.
  link.on("session.result", (result) => {
    if (!isDestroyed()) emitters.confirmresult.emit(result);
  });
  link.on("session.error", (event) => {
    if (!isDestroyed()) emitters.error.emit(event);
  });
}

// What the controller is sent for `confirm()`: the signal stays here, and a cvc element becomes its frame id.
function toConfirmRequest(params: ConfirmParams | undefined) {
  const { returnUrl, paymentMethod, fields } = params ?? {};
  return {
    ...(fields !== undefined && { fields: pickFields("confirm", fields) }),
    ...(returnUrl !== undefined && { returnUrl }),
    ...(paymentMethod !== undefined && {
      paymentMethod:
        "type" in paymentMethod
          ? {
              type: paymentMethod.type,
              ...(paymentMethod.save !== undefined && { save: paymentMethod.save }),
            }
          : {
              savedPaymentMethodId: paymentMethod.savedPaymentMethodId,
              // SECURITY: the element handle becomes its frame id; the code itself never reaches this page's JS.
              ...(paymentMethod.cvc !== undefined && {
                cvcFrameId: frameIdOf(paymentMethod.cvc),
              }),
            },
    }),
  };
}

function heldEndedResult(payment: PaymentSummary): ConfirmResult {
  return {
    status: "requires_payment_method",
    payment,
    error: {
      type: "wallet_error",
      code: "wallet_cancelled",
      message: HOLD_ENDED_MESSAGE,
      isRetryable: true,
    },
  };
}

function outcomeUnknownResult(payment: PaymentSummary): ConfirmResult {
  return {
    status: "unknown",
    payment,
    error: {
      type: "api_error",
      code: "payment_outcome_unknown",
      message: OUTCOME_UNKNOWN_MESSAGE,
      isRetryable: false,
    },
  };
}

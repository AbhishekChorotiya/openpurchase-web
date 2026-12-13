// Builds the PaymentSession proxy: starts a controller frame and mirrors its snapshots locally.
import {
  type AvailablePaymentMethod,
  type ConfirmParams,
  type ConfirmResult,
  type Elements,
  type ElementsOptions,
  type OpError,
  IntegrationError,
  type PaymentMethodsChange,
  type PaymentSession,
  type PaymentSessionOptions,
  type PaymentSessionSnapshot,
  type PaymentStatus,
  type PaymentStatusChange,
  type PaymentSummary,
  type SavedPaymentMethod,
  type SessionState,
} from "@openpurchase/core/public";

import { createControllerLink } from "../../shared/index.js";
import { createControllerFrame } from "../frames/create-controller-frame.js";
import { createElementFrame } from "../frames/create-element-frame.js";
import { createOverlayFrame } from "../frames/create-overlay-frame.js";
import { isNavigableUrl, navigatePage } from "../navigation/navigate.js";
import { createOverlayManager } from "../overlay/overlay-manager.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { isNoAnswerError, toErrorResult, toPublicError } from "./controller-errors.js";
import { pickCredential } from "./credentials.js";
import { createEmitter, type Emitter } from "./emitter.js";
import { createElements } from "./elements.js";
import { frameIdOf } from "./field-element.js";

// Longer than the engine's worst case for E1: 3 attempts of 10 s plus backoff.
const SESSION_INIT_TIMEOUT_MS = 45_000;
// Longer than the controller's confirm worst case: the engine's 100 s deadline, which pauses while a 3DS challenge is
// shown, plus that challenge's 10 min inactivity cap, plus the reconcile after it.
const CONFIRM_TIMEOUT_MS = 12 * 60_000;
const OVERLAY_EXPECT_TIMEOUT_MS = 10_000;
const OUTCOME_UNKNOWN_MESSAGE =
  "We could not confirm the result of this payment. Do not pay again until it has been checked.";

// Snapshots are mirrored locally so property reads on the proxy stay synchronous.
export async function initPaymentSession(
  // `locale` goes to the backend; `requestedLocale` is the merchant's own choice, which the UI resolves itself.
  page: {
    publishableKey: string;
    apiBaseUrl: string;
    locale: string;
    requestedLocale?: string | undefined;
  },
  options: PaymentSessionOptions,
): Promise<PaymentSession> {
  const { requestedLocale, ...sessionPage } = page;
  const { clientSecret, sdkAuthorization, signal } = options;
  // Also checked by core; failing here saves creating a frame for an obvious mistake.
  const credential = pickCredential("initPaymentSession", { clientSecret, sdkAuthorization });

  let frame;
  try {
    frame = await createControllerFrame(signal);
  } catch (error) {
    throw toPublicError(error);
  }
  const link = createControllerLink(frame.port);
  let confirmsInFlight = 0;
  // SECURITY: the controller may only move the page while the merchant's confirm() is waiting; the loader re-checks the URL.
  link.handle("navigate.request", ({ url }) => {
    const target =
      confirmsInFlight > 0
        ? isNavigableUrl(url, { isLocalHttpAllowed: __OP_ALLOW_LOCAL_API__ })
        : undefined;
    if (!target) return { accepted: false };
    // Later than the reply, so the controller hears `accepted` before the page unloads.
    setTimeout(() => {
      navigatePage(target);
    }, 0);
    return { accepted: true };
  });
  // SECURITY: like navigation, an overlay is honoured only while the merchant's confirm() is waiting.
  const presentation = createPresentationStore({ requestedLocale });
  const overlay = createOverlayManager({
    isConfirmInFlight: () => confirmsInFlight > 0,
    createFrame: () =>
      createOverlayFrame({
        controllerId: frame.controllerId,
        presentation,
        announce: async (frameId) => {
          await link.request(
            "overlay.expect",
            { frameId },
            { timeoutMs: OVERLAY_EXPECT_TIMEOUT_MS },
          );
        },
      }),
    onRemoved: (frameId) => {
      link.emit("frame.gone", { frameId });
    },
  });
  link.handle("overlay.request", () => overlay.request());
  link.on("overlay.release", () => {
    overlay.release();
  });
  let snapshot: PaymentSessionSnapshot;
  try {
    snapshot = Object.freeze(
      await link.request(
        "session.init",
        { ...sessionPage, ...credential },
        { signal, timeoutMs: SESSION_INIT_TIMEOUT_MS },
      ),
    );
  } catch (error) {
    overlay.destroy();
    link.close();
    frame.remove();
    throw toPublicError(error);
  }

  // Listeners are registered after the init reply, in the same turn: the next message cannot arrive before them.
  const subscribers = createEmitter<undefined>();
  const emitters = {
    statuschange: createEmitter<PaymentStatusChange>(),
    expire: createEmitter<undefined>(),
    paymentmethodschange: createEmitter<PaymentMethodsChange>(),
  };
  let isDestroyed = false;
  let previousStatus: PaymentStatus = snapshot.payment.status;
  // The mirror is assigned before any listener runs, so every listener reads the snapshot that caused it.
  link.on("session.snapshot", (next) => {
    if (isDestroyed) return;
    previousStatus = snapshot.payment.status;
    snapshot = Object.freeze(next);
    subscribers.emit(undefined);
  });
  // Sent after the snapshot that carries the change, so the mirror is current; the detail is read from it here.
  link.on("session.event", ({ type }) => {
    if (isDestroyed) return;
    if (type === "statuschange") {
      emitters.statuschange.emit({ status: snapshot.payment.status, previous: previousStatus });
    } else if (type === "expire") {
      emitters.expire.emit(undefined);
    } else {
      emitters.paymentmethodschange.emit({
        paymentMethods: snapshot.paymentMethods,
        savedPaymentMethods: snapshot.savedPaymentMethods,
      });
    }
  });

  const elements = createElements({
    controller: link,
    controllerId: frame.controllerId,
    createFrame: createElementFrame,
    presentation,
  });
  link.on("frame.focus", ({ frameId }) => {
    elements.focusFrame(frameId);
  });
  const session: PaymentSession = {
    get id(): string {
      return snapshot.id;
    },
    get state(): SessionState {
      return snapshot.state;
    },
    get payment(): PaymentSummary {
      return snapshot.payment;
    },
    get paymentMethods(): readonly AvailablePaymentMethod[] {
      return snapshot.paymentMethods;
    },
    get savedPaymentMethods(): readonly SavedPaymentMethod[] {
      return snapshot.savedPaymentMethods;
    },
    elements(options?: ElementsOptions): Elements {
      // A bare call never resets what an earlier `elements({ appearance })` set.
      if (options !== undefined) elements.update(options);
      return elements;
    },
    async refresh(options): Promise<{ error?: OpError }> {
      if (isDestroyed) {
        throw new IntegrationError("session_destroyed", "refresh(): the session was destroyed.");
      }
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
    getSnapshot: () => snapshot,
    on(type, listener) {
      if (!Object.hasOwn(emitters, type)) {
        throw new IntegrationError("invalid_option", "on(): unknown event type.");
      }
      if (typeof listener !== "function") {
        throw new IntegrationError("invalid_option", "on(): the listener must be a function.");
      }
      // Wrapped per registration, like `subscribe`: a function added twice is two listeners with their own unsubscribe.
      return (emitters[type] as Emitter<unknown>).add((data) => {
        (listener as (data: unknown) => void)(data);
      });
    },
    async confirm(params?: ConfirmParams): Promise<ConfirmResult> {
      if (isDestroyed) {
        throw new IntegrationError("session_destroyed", "confirm(): the session was destroyed.");
      }
      const request = toConfirmRequest(params);
      confirmsInFlight += 1;
      try {
        // The signal only stops this wait; it is never sent to the controller.
        return await link.request("session.confirm", request, {
          signal: params?.signal,
          timeoutMs: CONFIRM_TIMEOUT_MS,
        });
      } catch (error) {
        // The payment may have gone through: say so rather than suggest paying again.
        if (isNoAnswerError(error)) return outcomeUnknownResult(snapshot.payment);
        throw toPublicError(error);
      } finally {
        confirmsInFlight -= 1;
        // Also on an RPC timeout: the overlay must not outlive the confirm, and scroll and focus come back.
        if (confirmsInFlight === 0) overlay.release();
      }
    },
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      // Teardown first, each step guarded: one that throws must not leak the controller frame or skip the rest.
      try {
        try {
          elements.destroy();
        } finally {
          try {
            overlay.destroy();
          } finally {
            try {
              // Closing the link and removing the iframe ends the controller; its `pagehide` handler flushes telemetry.
              link.close();
            } finally {
              frame.remove();
            }
          }
        }
      } finally {
        snapshot = Object.freeze({ ...snapshot, state: "destroyed" });
        try {
          subscribers.emit(undefined);
        } finally {
          subscribers.clear();
          for (const emitter of Object.values(emitters)) emitter.clear();
        }
      }
    },
  };
  return Object.freeze(session);
}

// What the controller is sent for `confirm()`: the signal stays here, and a cvc element becomes its frame id.
function toConfirmRequest(params: ConfirmParams | undefined) {
  const { returnUrl, paymentMethod } = params ?? {};
  return {
    ...(returnUrl !== undefined && { returnUrl }),
    ...(paymentMethod !== undefined && {
      paymentMethod: {
        savedPaymentMethodId: paymentMethod.savedPaymentMethodId,
        // SECURITY: the element handle becomes its frame id; the code itself never reaches this page's JS.
        ...(paymentMethod.cvc !== undefined && { cvcFrameId: frameIdOf(paymentMethod.cvc) }),
      },
    }),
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

// Builds the PaymentSession proxy: starts a controller frame and mirrors its snapshots locally.
import {
  type AvailablePaymentMethod,
  type ConfirmParams,
  type ConfirmResult,
  type Elements,
  type ElementsOptions,
  type FormSchema,
  type FormValues,
  type GetFormSchemaOptions,
  type OpError,
  IntegrationError,
  type PaymentMethodsChange,
  type PaymentSession,
  type PaymentSessionErrorEvent,
  type PaymentSessionOptions,
  type PaymentSessionSnapshot,
  type PaymentStatus,
  type PaymentStatusChange,
  type PaymentSummary,
  type SavedPaymentMethod,
  type SessionState,
} from "@openpurchase/core/public";

import { isOneOf } from "@openpurchase/core/lib";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import { createControllerLink } from "../../shared/host-link/links.js";
import { createControllerFrame } from "../frames/create-controller-frame.js";
import { createElementFrame } from "../frames/create-element-frame.js";
import { createOverlayFrame } from "../frames/create-overlay-frame.js";
import { isNavigableUrl, navigatePage } from "../navigation/navigate.js";
import { createOverlayManager } from "../overlay/overlay-manager.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { isNoAnswerError, toErrorResult, toPublicError } from "./controller-errors.js";
import { pickCredential } from "./pick-credential.js";
import { addListener, createEmitter, type Emitters } from "./emitter.js";
import { createElements } from "./elements.js";
import { frameIdOf } from "./field-element.js";
import type { WalletsExtension } from "./wallets-extension.js";

// Longer than the engine's worst case for E1: 3 attempts of 10 s plus backoff.
const SESSION_INIT_TIMEOUT_MS = 45_000;
// Longer than the controller's confirm worst case: the engine's 100 s deadline, which pauses while a 3DS challenge is
// shown, plus that challenge's 10 min inactivity cap, plus the reconcile after it.
const CONFIRM_TIMEOUT_MS = 12 * 60_000;
const OVERLAY_EXPECT_TIMEOUT_MS = 10_000;
// SECURITY: the same caps as the controller's schema; a bigger `fields` is refused here, before it is sent.
const MAX_FIELD_ENTRIES = 32;
const MAX_FIELD_KEY_LENGTH = 64;
const MAX_FIELD_VALUE_LENGTH = 512;
const MAX_FIELDS_BYTES = 24 * 1024;
// Must stay longer than the engine's SCHEMA_WAIT_MS (11 s, the E2 request timeout plus a margin) plus one hop.
const FORM_TIMEOUT_MS = 15_000;
// Dev only: ids that are safe to print; anything else is only counted.
const PLAIN_FIELD_ID = /^[a-z_.]{1,64}$/;
const HOLD_ENDED_MESSAGE = "The approval is no longer held. Ask the customer to pay again.";
const OUTCOME_UNKNOWN_MESSAGE =
  "We could not confirm the result of this payment. Do not pay again until it has been checked.";

// Snapshots are mirrored locally so property reads on the proxy stay synchronous.
interface SessionEvents {
  statuschange: PaymentStatusChange;
  expire: undefined;
  paymentmethodschange: PaymentMethodsChange;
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
  options: PaymentSessionOptions,
  wallets: WalletsExtension,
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
  // The flows that may move the page or show an overlay: the merchant's confirm() calls, counted, and the controller's own wallet flow,
  // a flag (the core runs one at a time, and an `ended` that no `started` preceded cannot take the count below zero).
  let confirms = 0;
  let isWalletFlow = false;
  const hasFlow = (): boolean => confirms > 0 || isWalletFlow;
  // SECURITY: the controller may only move the page while a flow is active; the loader re-checks the URL.
  link.handle("navigate.request", ({ url }) => {
    const target = hasFlow()
      ? isNavigableUrl(url, { isLocalHttpAllowed: __OP_ALLOW_LOCAL_API__ })
      : undefined;
    if (!target) return { accepted: false };
    // Later than the reply, so the controller hears `accepted` before the page unloads.
    setTimeout(() => {
      navigatePage(target);
    }, 0);
    return { accepted: true };
  });
  // SECURITY: like navigation, an overlay is honoured only while a flow is active.
  const presentation = createPresentationStore({ requestedLocale });
  const overlay = createOverlayManager({
    isConfirmInFlight: hasFlow,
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
  // The controller's own flow (a wallet sheet's payment) counts like a confirm().
  link.on("wallet.flow", ({ state }) => {
    isWalletFlow = state === "started";
    if (!hasFlow()) overlay.release();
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
  const emitters: Emitters<SessionEvents> = {
    statuschange: createEmitter(),
    expire: createEmitter(),
    paymentmethodschange: createEmitter(),
    confirmresult: createEmitter(),
    error: createEmitter(),
  };
  let isDestroyed = false;
  // Dev only: the ids the merchant has rendered, to warn about `fields` ids that match none.
  const knownFieldIds = new Set<string>();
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

  // A payment no merchant `confirm()` carries (an express wallet payment), and a failure no call can report.
  link.on("session.result", (result) => {
    if (!isDestroyed) emitters.confirmresult.emit(result);
  });
  link.on("session.error", (event) => {
    if (!isDestroyed) emitters.error.emit(event);
  });

  const elements = createElements({
    controller: link,
    controllerId: frame.controllerId,
    createFrame: createElementFrame,
    presentation,
    wallets,
    paymentMethods: () => snapshot.paymentMethods,
    // Never throws: a hold that is gone is a retryable value, and a controller that did not answer may have charged.
    resumeHold: async (holdId) => {
      if (isDestroyed) return heldEndedResult(snapshot.payment);
      try {
        return await link.request("wallet.resume", { holdId }, { timeoutMs: CONFIRM_TIMEOUT_MS });
      } catch {
        return outcomeUnknownResult(snapshot.payment);
      }
    },
  });
  link.on("frame.focus", ({ frameId }) => {
    elements.focusFrame(frameId);
  });
  const formCall = async <T extends "form.schema" | "form.validate">(
    name: string,
    type: T,
    payload: Parameters<typeof link.request<T>>[1],
  ) => {
    try {
      if (isDestroyed) {
        throw new IntegrationError("session_destroyed", `${name}(): the session was destroyed.`);
      }
      return await link.request(type, payload, { timeoutMs: FORM_TIMEOUT_MS });
    } catch (error) {
      // destroy() closes the link, which rejects a pending request; that is not a retryable failure.
      if (isDestroyed) {
        throw new IntegrationError("session_destroyed", `${name}(): the session was destroyed.`);
      }
      throw toCallError(name, error);
    }
  };
  const warnIgnoredFields = (fields: FormValues) => {
    if (knownFieldIds.size === 0) return;
    const ignored = Object.keys(fields).filter((id) => !knownFieldIds.has(id));
    if (ignored.length === 0) return;
    const shown = ignored.every((id) => PLAIN_FIELD_ID.test(id))
      ? ignored.join(", ")
      : `${String(ignored.length)} ids`;
    console.warn(
      `OpenPurchase: confirm() ignores fields that are not in getFormSchema(): ${shown}.`,
    );
  };
  const onEvent = <K extends keyof SessionEvents>(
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
    on: onEvent,
    getFormSchema: async (paymentMethodType, options) => {
      const schema: FormSchema = await formCall("getFormSchema", "form.schema", {
        paymentMethodType,
        ...pickOptions("getFormSchema", options, ["billingCountry", "savedPaymentMethodId"]),
      });
      if (__OP_ALLOW_LOCAL_API__) for (const { id } of schema.fields) knownFieldIds.add(id);
      return schema;
    },
    validateForm: async (paymentMethodType, values, options) =>
      formCall("validateForm", "form.validate", {
        paymentMethodType,
        ...pickOptions("validateForm", options, ["savedPaymentMethodId"]),
        values: pickFields("validateForm", values),
      }),
    async confirm(params?: ConfirmParams): Promise<ConfirmResult> {
      if (isDestroyed) {
        throw new IntegrationError("session_destroyed", "confirm(): the session was destroyed.");
      }
      const request = toConfirmRequest(params);
      if (__OP_ALLOW_LOCAL_API__ && request.fields) warnIgnoredFields(request.fields);
      confirms += 1;
      try {
        // The signal only stops this wait; it is never sent to the controller.
        return await link.request("session.confirm", request, {
          signal: params?.signal,
          timeoutMs: CONFIRM_TIMEOUT_MS,
        });
      } catch (error) {
        // The payment may have gone through: say so rather than suggest paying again.
        if (isNoAnswerError(error)) return outcomeUnknownResult(snapshot.payment);
        throw toCallError("confirm", error);
      } finally {
        confirms -= 1;
        // Also on an RPC timeout: the overlay must not outlive the flow, and scroll and focus come back.
        if (!hasFlow()) overlay.release();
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

// A reply the controller refused as too large means the request was, which is the caller's mistake.
function toCallError(name: string, error: unknown): unknown {
  return error instanceof RpcError && error.code === "too_large"
    ? new IntegrationError("invalid_option", `${name}(): the values are too large.`)
    : toPublicError(error);
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// Explicit key picking: an unknown key or an empty or non-string value is refused, naming the option, never its value.
function pickOptions(
  name: string,
  options: GetFormSchemaOptions | undefined,
  allowed: readonly (keyof GetFormSchemaOptions)[],
): GetFormSchemaOptions {
  if (options === undefined) return {};
  if (!isPlainObject(options)) {
    throw new IntegrationError("invalid_option", `${name}(): options must be an object.`);
  }
  const picked: Record<string, string> = {};
  for (const key of Object.keys(options)) {
    if (!isOneOf(allowed, key)) {
      throw new IntegrationError("invalid_option", `${name}(): unknown option.`);
    }
    const value: unknown = options[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") {
      throw new IntegrationError("invalid_option", `${name}(): ${key} must be a non-empty string.`);
    }
    picked[key] = value;
  }
  return picked;
}

// SECURITY: values are customer entries; the errors name the option, never a key or a value.
function pickFields(name: string, values: FormValues): FormValues {
  const bad = (reason: string) => new IntegrationError("invalid_option", `${name}(): ${reason}`);
  if (!isPlainObject(values)) throw bad("fields must be a plain object of strings.");
  const entries = Object.entries(values);
  if (entries.length > MAX_FIELD_ENTRIES) throw bad("fields has too many entries.");
  for (const [key, value] of entries) {
    if (typeof value !== "string") throw bad("every field value must be a string.");
    if (key === "" || key.length > MAX_FIELD_KEY_LENGTH || value.length > MAX_FIELD_VALUE_LENGTH) {
      throw bad("a field id or value is too long.");
    }
  }
  // A copy: `fromEntries` keeps an own `__proto__` key as data, and later changes by the caller do not reach the send.
  const copy = Object.fromEntries(entries);
  if (JSON.stringify(copy).length > MAX_FIELDS_BYTES) throw bad("fields is too large.");
  return copy;
}

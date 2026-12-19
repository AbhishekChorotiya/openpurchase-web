// Host-link handler for session.confirm: runs the engine's confirm and returns the public result.
// Four modes, decided here and never by a flag from the page: an explicit `paymentMethod` (headless), the payment
// element's selection, the card elements (a new card), or nothing mounted (the engine refuses).
import { toOpError } from "@openpurchase/core/api";
import { findMethodRow } from "@openpurchase/core/api";
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import {
  type ConfirmResult,
  IntegrationError,
  type OpErrorCode,
  type PaymentSessionSnapshot,
} from "@openpurchase/core/public";
import { type ConfirmOptions, type SessionEngine } from "@openpurchase/core/session";
import { type FormError } from "@openpurchase/core/forms";
import { toSecureFieldRef } from "@openpurchase/core/ports";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import type { SelectionKey } from "../../shared/protocol/messages/controller-payment.js";
import type { CollectedForm, FormCollect } from "../providers/form-collect.js";
import type { CollectedPayment, PaymentCollect } from "../providers/payment-collect.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import type { PaymentFrameSelection, SelectionContext } from "../state/selection-context.js";
import { requireEngine } from "./require-engine.js";

interface ConfirmRequest {
  returnUrl?: string | undefined;
  paymentMethod?:
    | { savedPaymentMethodId: string; cvcFrameId?: string | undefined }
    | { type: string; save?: boolean | undefined }
    | undefined;
  fields?: Record<string, string> | undefined;
}

interface SessionConfirmDeps {
  getEngine: () => SessionEngine | undefined;
  registry: FrameRegistry;
  forms: FormCollect;
  payments: PaymentCollect;
  /** The selection the payment frame is frozen with, read by the secure input provider. */
  selections: SelectionContext;
  logger: Pick<Logger, "log">;
  /** The texts of a refused form field, in the session's locale. */
  messages: (code: OpErrorCode) => string;
  formMessages: (code: FormError["code"]) => string;
  /** Asks the loader to focus the frame. */
  focusFrame: (frameId: string) => void;
  onSettled?: () => void;
  /**
   * Told when the confirm starts and ends collecting the customer's entries: the engine is not busy until its own start, so the wallet
   * buttons are kept off by the controller meanwhile (they ride the `wallet.busy` message).
   */
  onCollecting?: (isCollecting: boolean) => void;
}

// What the confirm pays with and where its entries come from.
interface Selected {
  readonly kind: "newCard" | "savedCard" | "method";
  readonly paymentMethod?: ConfirmOptions["paymentMethod"];
  readonly saveConsent?: { readonly isChecked: boolean };
  /** The payment frame that answers the card parts, and the selection it answers for. */
  readonly owner?: PaymentFrameSelection;
  /** What the payment frame answered, and the lists it was asked against, when it supplied the selection. */
  readonly from?: PaymentFrameSelection & { readonly lists: Lists };
  /** The payment frame's own entries, when it supplied the selection. */
  readonly entries?: Pick<Extract<CollectedForm, { kind: "values" }>, "values" | "edited">;
}

const NEW_CARD_KEY: SelectionKey = { kind: "new", category: "card", type: "card" };

// What the lists were when the payment frame was asked; a refresh in between makes the answer stale (identity, like the store's).
interface Lists {
  readonly methods: PaymentSessionSnapshot["paymentMethods"];
  readonly saved: PaymentSessionSnapshot["savedPaymentMethods"];
}

const listsOf = ({ paymentMethods, savedPaymentMethods }: PaymentSessionSnapshot): Lists => ({
  methods: paymentMethods,
  saved: savedPaymentMethods,
});

export function createSessionConfirmHandler(
  deps: SessionConfirmDeps,
): (request: ConfirmRequest) => Promise<ConfirmResult> {
  const { getEngine, registry, forms, payments, selections, logger } = deps;
  const { messages, formMessages, focusFrame, onSettled, onCollecting } = deps;
  let isRunning = false;
  return async (request) => {
    const engine = requireEngine(getEngine, "session.confirm");
    // A second confirm while one runs must not thaw the frame or clear the selection the first still reads; the engine refuses it too.
    if (isRunning) {
      throw new IntegrationError(
        "flow_in_progress",
        "confirm(): the previous confirm has not ended.",
      );
    }
    const explicit = planExplicit(request, engine.snapshot.getState(), registry);
    // An early check before anything is collected: a start the session would refuse (a wallet sheet is open, a refresh runs) costs the
    // customer no collect and no frame freeze. The engine answers it with its own refusal value; nothing is sent.
    if (engine.wallets.startRefusal("confirm") !== undefined) return engine.confirm({});
    isRunning = true;
    onCollecting?.(true);
    // The overlay (if one was shown) goes away with the confirm, whatever its result.
    try {
      let selected: Selected = explicit ?? { kind: "newCard" };
      // An explicit choice that the payment frame answers for still goes through `payment.collect`: that is what freezes the frame
      // for the key (its card answers are released only for a frozen key) and what brings its non-card entries.
      if (
        registry.linkedPayments().length > 0 &&
        (explicit === undefined || explicit.owner !== undefined)
      ) {
        const lists = listsOf(engine.snapshot.getState());
        const paid = await payments.collect();
        if (paid !== undefined && paid.kind !== "selected") {
          focusFrame(paid.frameId);
          return paymentRefusal(engine, paid, messages, formMessages);
        }
        if (paid !== undefined) {
          // The host named the key; the frame verifies it is the one on screen.
          const isOther =
            explicit?.owner !== undefined && !isSameKey(explicit.owner.key, paid.selection);
          if (isOther || isStale(paid.selection, engine.snapshot.getState())) {
            return await staleSelection(paid.frameId, paid.selection);
          }
          selected =
            explicit === undefined
              ? fromFrame(paid, lists)
              : {
                  ...explicit,
                  from: { frameId: paid.frameId, key: paid.selection, lists },
                  entries: { values: paid.values, edited: paid.edited },
                };
        }
      }
      requireReturnUrl(selected, request.returnUrl, engine.snapshot.getState());
      if (selected.owner !== undefined) selections.begin(selected.owner);

      // A saved card pays with its vaulted billing: the address element is still asked, but its entries are neither validated nor required.
      // Neither are they for a method with its own form: the address element is checked for a new card only.
      const isSaved = selected.kind === "savedCard";
      const collected = await forms.collect({ validate: selected.kind === "newCard" });
      if (collected?.kind === "errors") {
        // The frame refused its own entries (a cleared prefilled field fails there, not in the engine, which would refill it).
        const first = collected.errors[0];
        if (first !== undefined) {
          focusFrame(collected.frameId);
          return refusal(engine, first, messages, formMessages);
        }
      }
      if (collected?.kind === "unavailable" && !isSaved) {
        // The customer's entries are unknown; paying with the server's defaults would drop them silently.
        focusFrame(collected.frameId);
        return unavailable(engine, messages, formMessages);
      }
      const entries = combineEntries(selected.entries, collected);
      const { merged, cleared } = mergeEntries(request.fields, entries, isSaved);
      // SECURITY: no await between this check and the call into the engine, whose prefix up to `flow.start` is synchronous too.
      if (
        selected.from !== undefined &&
        !isSameLists(selected.from.lists, listsOf(engine.snapshot.getState()))
      ) {
        return await staleSelection(selected.from.frameId, selected.from.key);
      }
      let refused: readonly FormError[] = [];
      const result = await engine.confirm({
        ...(request.returnUrl !== undefined && { returnUrl: request.returnUrl }),
        ...(selected.paymentMethod !== undefined && { paymentMethod: selected.paymentMethod }),
        ...(selected.saveConsent !== undefined && { saveConsent: selected.saveConsent }),
        ...((entries !== undefined || request.fields !== undefined) && {
          // SECURITY: customer data; sealed here, revealed only by the form engine.
          forms: {
            values: markSensitive(merged),
            cleared,
            onRefused: (errors) => {
              refused = errors;
            },
          },
        }),
      });
      // The page gets the result only after the frame shows the errors, so Pay never re-enables with nothing shown.
      if (refused.length > 0) await showRefused(refused);
      return result;
    } finally {
      isRunning = false;
      onCollecting?.(false);
      selections.end();
      payments.settled();
      onSettled?.();
    }
  };

  // The selection or the lists moved between the customer's pick and the POST: nothing was sent, the customer picks again.
  async function staleSelection(frameId: string, key: SelectionKey): Promise<ConfirmResult> {
    const engine = requireEngine(getEngine, "session.confirm");
    logger.log("payment.confirm.selection_stale", {
      "openpurchase.payment_method.type": safe(key.kind === "new" ? key.type : "card"),
      saved: key.kind === "saved",
    });
    payments.stale();
    await payments.showErrors([
      { code: "field_required", message: formMessages("field_required") },
    ]);
    focusFrame(frameId);
    return {
      status: "requires_payment_method",
      payment: engine.snapshot.getState().payment,
      // Retryable: the customer picks again.
      error: toOpError("payment_method_unavailable", messages, { isRetryable: true }),
    };
  }

  // Each refused id goes to the frame that renders it: the address frame for the ids it claims, the payment frame for the rest, which
  // includes an id no frame renders (the payment frame then shows its generic error and asks for its projection again).
  async function showRefused(refused: readonly FormError[]): Promise<void> {
    const [paymentFrame] = registry.linkedPayments();
    if (paymentFrame === undefined) {
      const frameId = await forms.showErrors(refused, formMessages);
      if (frameId !== undefined) focusFrame(frameId);
      return;
    }
    const claimed = registry.claimedIds();
    const forAddress = refused.filter(({ field }) => claimed.has(field));
    const forPayment = refused.filter(({ field }) => !claimed.has(field));
    const addressFrameId =
      forAddress.length > 0 ? await forms.showErrors(forAddress, formMessages) : undefined;
    if (forPayment.length > 0) {
      await payments.showErrors(
        forPayment.map(({ field, code }) => ({ field, code, message: formMessages(code) })),
      );
    }
    const first = refused[0];
    const firstFrameId =
      first !== undefined && claimed.has(first.field) ? addressFrameId : paymentFrame.frameId;
    if (firstFrameId !== undefined) focusFrame(firstFrameId);
  }
}

// The explicit choice of a headless caller (or of a page that renders its own buttons); undefined when there is none.
// It bypasses the payment frame for the selection: the host names it, and the frame verifies the key it is asked for.
function planExplicit(
  { paymentMethod, returnUrl }: ConfirmRequest,
  snapshot: PaymentSessionSnapshot,
  registry: FrameRegistry,
): Selected | undefined {
  if (paymentMethod === undefined) return undefined;
  const selected =
    "savedPaymentMethodId" in paymentMethod
      ? planSaved(paymentMethod, registry)
      : planByType(paymentMethod, snapshot, registry);
  requireReturnUrl(selected, returnUrl, snapshot);
  return selected;
}

function planSaved(
  {
    savedPaymentMethodId,
    cvcFrameId,
  }: { savedPaymentMethodId: string; cvcFrameId?: string | undefined },
  registry: FrameRegistry,
): Selected {
  const cvc = cvcFrameId === undefined ? undefined : checkSavedCvcFrame(registry, cvcFrameId);
  return {
    kind: "savedCard",
    paymentMethod: {
      savedPaymentMethodId,
      ...(cvc !== undefined && { cvc: toSecureFieldRef(cvc) }),
    },
    // A payment frame answers the security code only for the saved card it is asked for.
    ...(cvc !== undefined &&
      registry.isPayment(cvc) && {
        owner: { frameId: cvc, key: { kind: "saved", id: savedPaymentMethodId } },
      }),
  };
}

// A type alone names a method only when the list holds it once (`sepa` exists under two categories).
function planByType(
  { type, save }: { type: string; save?: boolean | undefined },
  snapshot: PaymentSessionSnapshot,
  registry: FrameRegistry,
): Selected {
  if (type === "card") {
    // With a payment element mounted its card panel answers; otherwise the card elements do.
    const [payment] = registry.linkedPayments();
    return {
      kind: "newCard",
      ...(save !== undefined && { saveConsent: { isChecked: save } }),
      ...(payment !== undefined && { owner: { frameId: payment.frameId, key: NEW_CARD_KEY } }),
    };
  }
  const listed = snapshot.paymentMethods.filter((method) => method.type === type);
  const [only] = listed;
  if (only === undefined || listed.length !== 1) {
    throw new IntegrationError(
      "unknown_payment_method",
      "confirm(): the payment method type is not in this session's list.",
    );
  }
  return { kind: "method", paymentMethod: { category: only.category, type } };
}

function fromFrame(paid: Extract<CollectedPayment, { kind: "selected" }>, lists: Lists): Selected {
  const { selection, values, edited, saveRequested: isSaveRequested, frameId } = paid;
  const entries = { values, edited };
  const from = { frameId, key: selection, lists };
  if (selection.kind === "saved") {
    return {
      kind: "savedCard",
      paymentMethod: {
        savedPaymentMethodId: selection.id,
        cvc: toSecureFieldRef(frameId),
      },
      owner: { frameId, key: selection },
      from,
      entries,
    };
  }
  if (selection.category === "card" && selection.type === "card") {
    return {
      kind: "newCard",
      saveConsent: { isChecked: isSaveRequested },
      owner: { frameId, key: selection },
      from,
      entries,
    };
  }
  return {
    kind: "method",
    paymentMethod: { category: selection.category, type: selection.type },
    from,
    entries,
  };
}

// A redirect method cannot pay without a return URL; checked before any collect so a missing one never costs a form collect (the engine checks again for a headless caller).
function requireReturnUrl(
  selected: Selected,
  returnUrl: string | undefined,
  snapshot: PaymentSessionSnapshot,
): void {
  if (selected.kind !== "method" || (returnUrl ?? snapshot.payment.returnUrl) !== undefined) return;
  throw new IntegrationError(
    "return_url_required",
    "confirm(): this payment method redirects, so pass returnUrl or set it on the payment.",
  );
}

// The key must still name a listed, usable choice: a saved card that is gone or expired, a method the list no longer holds or the SDK cannot confirm.
function isStale(
  key: SelectionKey,
  { paymentMethods, savedPaymentMethods }: PaymentSessionSnapshot,
): boolean {
  if (key.kind === "saved") {
    return !savedPaymentMethods.some(
      ({ id, card }) => id === key.id && card !== undefined && !card.isExpired,
    );
  }
  const isListed = paymentMethods.some(
    ({ category, type }) => category === key.category && type === key.type,
  );
  const isCard = key.category === "card" && key.type === "card";
  return !isListed || (!isCard && findMethodRow(key.category, key.type) === undefined);
}

function isSameKey(a: SelectionKey, b: SelectionKey): boolean {
  if (a.kind === "saved") return b.kind === "saved" && a.id === b.id;
  return b.kind === "new" && a.category === b.category && a.type === b.type;
}

function isSameLists(a: Lists, b: Lists): boolean {
  return a.methods === b.methods && a.saved === b.saved;
}

// The payment frame's entries and the address frames' entries are one set; the address element wins for the ids it renders (ADR-044),
// and the payment frame's schema leaves them out, so the two overlap only when an address frame rendered an id after the projection.
function combineEntries(
  payment: Selected["entries"],
  address: CollectedForm | undefined,
): CollectedForm | undefined {
  if (payment === undefined) return address;
  if (address?.kind !== "values") return { kind: "values", ...payment };
  const values: Sensitive<Readonly<Record<string, string>>> = markSensitive({
    ...revealSensitive(payment.values),
    ...revealSensitive(address.values),
  });
  return { kind: "values", values, edited: [...payment.edited, ...address.edited] };
}

// The element wins for the ids it renders, where the customer changed them (a cleared field is blank and is not
// refilled from a default; a saved card sends only what the customer filled in); `fields` fills the ids it does not render and wins over the element's untouched seeds.
function mergeEntries(
  fields: Record<string, string> | undefined,
  collected: CollectedForm | undefined,
  isSaved: boolean,
): { merged: Record<string, string>; cleared: string[] } {
  const own = Object.entries(fields ?? {});
  if (collected?.kind !== "values") return { merged: Object.fromEntries(own), cleared: [] };
  const entries = Object.entries(revealSensitive(collected.values)).filter(
    ([, value]) => !(isSaved && value.trim().length === 0),
  );
  const present = new Set(entries.map(([id]) => id));
  const edited = new Set(collected.edited.filter((id) => present.has(id)));
  const taken = own.filter(([id]) => !edited.has(id));
  const fromFrame = entries.filter(
    ([id]) => edited.has(id) || !taken.some(([takenId]) => takenId === id),
  );
  const cleared = fromFrame
    .filter(([id, value]) => edited.has(id) && value.trim().length === 0)
    .map(([id]) => id);
  // `fromEntries` keeps an own `__proto__` key as data.
  return { merged: Object.fromEntries([...taken, ...fromFrame]), cleared };
}

function unavailable(
  engine: SessionEngine,
  messages: (code: OpErrorCode) => string,
  formMessages: (code: FormError["code"]) => string,
): ConfirmResult {
  return {
    status: "requires_payment_method",
    payment: engine.snapshot.getState().payment,
    error: {
      ...toOpError("field_invalid", messages, { isRetryable: true }),
      message: formMessages("field_invalid"),
    },
  };
}

function refusal(
  engine: SessionEngine,
  { field, code }: FormError,
  messages: (code: OpErrorCode) => string,
  formMessages: (code: FormError["code"]) => string,
): ConfirmResult {
  return {
    status: "requires_payment_method",
    payment: engine.snapshot.getState().payment,
    error: { ...toOpError(code, messages), message: formMessages(code), field },
  };
}

function paymentRefusal(
  engine: SessionEngine,
  paid: Exclude<CollectedPayment, { kind: "selected" }>,
  messages: (code: OpErrorCode) => string,
  formMessages: (code: FormError["code"]) => string,
): ConfirmResult {
  const first = paid.kind === "errors" ? paid.errors[0] : undefined;
  // The frame already shows its errors; one that cannot speak (not ready, timed out, closed) is a retryable `field_invalid`.
  if (first === undefined) return unavailable(engine, messages, formMessages);
  const { field, code } = first;
  return {
    status: "requires_payment_method",
    payment: engine.snapshot.getState().payment,
    error: {
      ...toOpError(code, messages),
      message: formMessages(code),
      ...(field !== undefined && { field }),
    },
  };
}

// SECURITY: the host names the frame; only one announced as a saved-card security code field (or as the payment frame) and linked may answer.
function checkSavedCvcFrame(registry: FrameRegistry, frameId: string): string {
  const isPayment = registry.isPayment(frameId);
  const frame = registry.get(frameId);
  if (!isPayment && (frame?.type !== "cardCvc" || !frame.isSavedCvc)) {
    throw new IntegrationError(
      "invalid_option",
      "confirm(): `paymentMethod.cvc` must be a security code element created with `brand`, or the payment element.",
    );
  }
  const isLinked = isPayment
    ? registry.linkedPayments().some((linked) => linked.frameId === frameId)
    : registry.linked().some((linked) => linked.frameId === frameId);
  if (!isLinked) {
    throw new IntegrationError(
      "required_field_missing",
      "confirm(): mount the security code element first.",
    );
  }
  return frameId;
}

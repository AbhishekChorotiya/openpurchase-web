// What a `session.confirm` pays with, one function per confirm mode: an explicit `paymentMethod` (headless) and the
// payment element's selection. The card elements (a new card) and nothing mounted need none: the handler starts from a
// new card, and the engine refuses when nothing answers for it.
import { toSecureFieldRef } from "@openpurchase/core/lib";
import { IntegrationError } from "@openpurchase/core/public";
import type { ConfirmOptions, SessionSnapshot } from "@openpurchase/core/session";

import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { CollectedForm } from "../providers/form-collect.js";
import type { CollectedPayment } from "../providers/payment-collect.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import type { PaymentFrameSelection } from "../state/selection-context.js";

export interface ConfirmRequest {
  returnUrl?: string | undefined;
  paymentMethod?:
    | { savedPaymentMethodId: string; cvcFrameId?: string | undefined }
    | { type: string; save?: boolean | undefined }
    | undefined;
  fields?: Record<string, string> | undefined;
}

// What the confirm pays with and where its entries come from.
export interface Selected {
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
  readonly methods: SessionSnapshot["paymentMethods"];
  readonly saved: SessionSnapshot["savedPaymentMethods"];
}

type SelectedPayment = Extract<CollectedPayment, { kind: "selected" }>;

export const listsOf = ({ paymentMethods, savedPaymentMethods }: SessionSnapshot): Lists => ({
  methods: paymentMethods,
  saved: savedPaymentMethods,
});

export function isSameLists(a: Lists, b: Lists): boolean {
  return a.methods === b.methods && a.saved === b.saved;
}

// The explicit choice of a headless caller (or of a page that renders its own buttons); undefined when there is none.
// It bypasses the payment frame for the selection: the host names it, and the frame verifies the key it is asked for.
export function planExplicit(
  { paymentMethod, returnUrl }: ConfirmRequest,
  snapshot: SessionSnapshot,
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
  snapshot: SessionSnapshot,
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

/** The selection once the payment frame answered: its own pick, or the host's named choice with the frame's entries. */
export function withAnswer(
  explicit: Selected | undefined,
  paid: SelectedPayment,
  lists: Lists,
): Selected {
  if (explicit === undefined) return fromFrame(paid, lists);
  const { frameId, selection, values, edited } = paid;
  return {
    ...explicit,
    from: { frameId, key: selection, lists },
    entries: { values, edited },
  };
}

function fromFrame(paid: SelectedPayment, lists: Lists): Selected {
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
export function requireReturnUrl(
  selected: Selected,
  returnUrl: string | undefined,
  snapshot: SessionSnapshot,
): void {
  if (selected.kind !== "method" || (returnUrl ?? snapshot.payment.returnUrl) !== undefined) return;
  throw new IntegrationError(
    "return_url_required",
    "confirm(): this payment method redirects, so pass returnUrl or set it on the payment.",
  );
}

/** The host named another key than the one on screen, or the key no longer names a usable choice. */
export function isOutdatedPick(
  explicit: Selected | undefined,
  key: SelectionKey,
  snapshot: SessionSnapshot,
): boolean {
  if (explicit?.owner !== undefined && !isSameKey(explicit.owner.key, key)) return true;
  return isStale(key, snapshot);
}

// The key must still name a listed, usable choice: a saved card that is gone or expired, a method the list no longer holds or the SDK cannot confirm.
function isStale(
  key: SelectionKey,
  { paymentMethods, savedPaymentMethods }: SessionSnapshot,
): boolean {
  if (key.kind === "saved") {
    return !savedPaymentMethods.some(
      ({ id, card }) => id === key.id && card !== undefined && !card.isExpired,
    );
  }
  const listed = paymentMethods.find(
    ({ category, type }) => category === key.category && type === key.type,
  );
  return listed?.kind !== "card" && listed?.kind !== "redirect";
}

function isSameKey(a: SelectionKey, b: SelectionKey): boolean {
  if (a.kind === "saved") return b.kind === "saved" && a.id === b.id;
  return b.kind === "new" && a.category === b.category && a.type === b.type;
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

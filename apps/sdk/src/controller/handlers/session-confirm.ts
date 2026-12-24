// Host-link handler for session.confirm: runs the engine's confirm and returns the public result.
// Four modes, decided here and never by a flag from the page: an explicit `paymentMethod` (headless), the payment
// element's selection, the card elements (a new card), or nothing mounted (the engine refuses).
import { toOpError } from "@openpurchase/core/api";
import { markSensitive, revealSensitive, type Sensitive } from "@openpurchase/core/lib";
import { type ConfirmResult, IntegrationError, type OpErrorCode } from "@openpurchase/core/public";
import type { ConfirmOptions, SessionEngine } from "@openpurchase/core/session";
import type { FormError } from "@openpurchase/core/forms";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";
import type { CollectedForm, FormCollect } from "../providers/form-collect.js";
import type { CollectedPayment, PaymentCollect } from "../providers/payment-collect.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import type { SelectionContext } from "../state/selection-context.js";
import {
  type ConfirmRequest,
  isOutdatedPick,
  isSameLists,
  listsOf,
  planExplicit,
  requireReturnUrl,
  type Selected,
  withAnswer,
} from "./confirm-selection.js";
import { requireEngine } from "./require-engine.js";

interface SessionConfirmDependencies {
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

export function createSessionConfirmHandler(
  dependencies: SessionConfirmDependencies,
): (request: ConfirmRequest) => Promise<ConfirmResult> {
  const { getEngine, registry, forms, payments, selections, logger } = dependencies;
  const { messages, formMessages, focusFrame, onSettled, onCollecting } = dependencies;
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
          if (isOutdatedPick(explicit, paid.selection, engine.snapshot.getState())) {
            return await staleSelection(paid.frameId, paid.selection);
          }
          selected = withAnswer(explicit, paid, lists);
        }
      }
      requireReturnUrl(selected, request.returnUrl, engine.snapshot.getState());
      if (selected.owner !== undefined) selections.begin(selected.owner);

      // A saved card pays with its vaulted billing: the address element is still asked, but its entries are neither validated nor required.
      // Neither are they for a method with its own form: the address element is checked for a new card only.
      const isSaved = selected.kind === "savedCard";
      const collected = await forms.collect({ validate: selected.kind === "newCard" });
      const problem = addressProblem(collected, isSaved);
      if (problem !== undefined) {
        focusFrame(problem.frameId);
        return problem.error === undefined
          ? unavailable(engine, messages, formMessages)
          : refusal(engine, problem.error, messages, formMessages);
      }
      const entries = combineEntries(selected.entries, collected);
      let refused: readonly FormError[] = [];
      const sealed = formsToSend(request.fields, entries, isSaved, (errors) => {
        refused = errors;
      });
      // SECURITY: no await between this check and the call into the engine, whose prefix up to `flow.start` is synchronous too.
      if (
        selected.from !== undefined &&
        !isSameLists(selected.from.lists, listsOf(engine.snapshot.getState()))
      ) {
        return await staleSelection(selected.from.frameId, selected.from.key);
      }
      const result = await engine.confirm(toConfirmOptions(request.returnUrl, selected, sealed));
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
  const frameEntries = entries.filter(
    ([id]) => edited.has(id) || !taken.some(([takenId]) => takenId === id),
  );
  const cleared = frameEntries
    .filter(([id, value]) => edited.has(id) && value.trim().length === 0)
    .map(([id]) => id);
  // `fromEntries` keeps an own `__proto__` key as data.
  return { merged: Object.fromEntries([...taken, ...frameEntries]), cleared };
}

// SECURITY: customer data; sealed here, revealed only by the form engine. Nothing goes with the confirm when no frame
// answered and the page passed no `fields`.
function formsToSend(
  fields: Record<string, string> | undefined,
  entries: CollectedForm | undefined,
  isSaved: boolean,
  onRefused: (errors: readonly FormError[]) => void,
): ConfirmOptions["forms"] {
  if (entries === undefined && fields === undefined) return undefined;
  const { merged, cleared } = mergeEntries(fields, entries, isSaved);
  return { values: markSensitive(merged), cleared, onRefused };
}

function toConfirmOptions(
  returnUrl: string | undefined,
  { paymentMethod, saveConsent }: Selected,
  forms: ConfirmOptions["forms"],
): ConfirmOptions {
  return {
    ...(returnUrl !== undefined && { returnUrl }),
    ...(paymentMethod !== undefined && { paymentMethod }),
    ...(saveConsent !== undefined && { saveConsent }),
    ...(forms !== undefined && { forms }),
  };
}

// What the address frames answered that ends the confirm, and the frame the customer is taken to; `error` is absent
// when the frame's entries are unknown.
function addressProblem(
  collected: CollectedForm | undefined,
  isSaved: boolean,
): { readonly frameId: string; readonly error?: FormError } | undefined {
  if (collected?.kind === "errors") {
    // The frame refused its own entries (a cleared prefilled field fails there, not in the engine, which would refill it).
    const [first] = collected.errors;
    if (first !== undefined) return { frameId: collected.frameId, error: first };
  }
  // The customer's entries are unknown; paying with the server's defaults would drop them silently.
  return collected?.kind === "unavailable" && !isSaved ? { frameId: collected.frameId } : undefined;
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

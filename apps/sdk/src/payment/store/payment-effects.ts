// What follows a change of the selection or the entries: the public change (sent only when it differs from the last one),
// the screen reader's words, the emptied inputs and the release of a freeze nobody ended.
import type { FormModel } from "../../shared/form-render/form-model.js";
import { methodLabel, paymentMessage, savedLabel } from "../payment-text.js";
import {
  changeEvent,
  type PaymentChange,
  type PaymentOptions,
} from "../selection/selection-view.js";
import type { Effect } from "../selection/reducer.js";
import type { MethodProjections } from "./method-projections.js";
import type { CardInputs } from "./payment-answers.js";
import { shownError } from "./payment-errors.js";
import type { PaymentSnapshot } from "./payment-snapshot.js";

const EMPTY_CHANGE: PaymentChange = {
  complete: false,
  empty: true,
  selected: null,
  saveRequested: false,
};

export function createPaymentEffects({
  current,
  listOptions,
  values,
  projections,
  cardInputs,
  announce,
  emitChange,
  releaseAfterMs,
  release,
}: {
  current: () => PaymentSnapshot;
  listOptions: () => PaymentOptions;
  values: FormModel;
  projections: MethodProjections;
  cardInputs: CardInputs;
  announce: (text: string) => void;
  emitChange: (change: PaymentChange) => void;
  releaseAfterMs: number;
  /** Thaws a frame whose confirm never reported. */
  release: () => void;
}): {
  publish: () => void;
  run: (effects: readonly Effect[]) => void;
  /** The frame froze or thawed: a freeze is released after `releaseAfterMs`. */
  syncFreezeTimer: (isFrozen: boolean) => void;
  /** No change is sent after this, and a pending freeze release is dropped. */
  stop: () => void;
} {
  let lastChange = JSON.stringify(EMPTY_CHANGE);
  let isStopped = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  function publish(): void {
    const snapshot = current();
    const { view, effective, state } = snapshot;
    if (!view || isStopped) return;
    const error = shownError(snapshot, values, projections);
    const change = changeEvent({ state, effective, view, options: listOptions(), error });
    const key = JSON.stringify(change);
    if (key === lastChange) return;
    lastChange = key;
    emitChange(change);
  }

  function announceSelected(): void {
    const { effective } = current();
    if (effective.kind === "none") return;
    const method =
      effective.kind === "method"
        ? methodLabel(paymentMessage, effective.method.type)
        : savedLabel(paymentMessage, effective.saved);
    announce(paymentMessage("payment.method.selected", { method }));
  }

  function clearTyped(): void {
    values.clear();
    cardInputs.card.current?.clear();
    cardInputs.cvc.current?.clear();
  }

  return {
    publish,
    run(effects) {
      for (const effect of effects) {
        switch (effect.type) {
          case "change":
            publish();
            break;
          case "announce":
            if (effect.what === "selected") announceSelected();
            else announce(paymentMessage("payment.select.required"));
            break;
          case "clear":
            clearTyped();
            break;
          default: {
            const unreachable: never = effect;
            return unreachable;
          }
        }
      }
    },
    syncFreezeTimer(isFrozen) {
      clearTimeout(releaseTimer);
      releaseTimer = isFrozen ? setTimeout(release, releaseAfterMs) : undefined;
    },
    stop() {
      isStopped = true;
      clearTimeout(releaseTimer);
    },
  };
}

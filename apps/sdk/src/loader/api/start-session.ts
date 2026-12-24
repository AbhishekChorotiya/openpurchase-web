// Starts a controller frame and runs a session's init request on it: the part of every session proxy that is not about
// what the session does.
import type { SessionState } from "@openpurchase/core/public";

import { createControllerLink } from "../../shared/host-link/links.js";
import type { ControllerLink } from "./controller-link.js";
import { createControllerFrame } from "../frames/create-controller-frame.js";
import { parseNavigableUrl, navigatePage } from "../navigation/navigate.js";
import { createOverlayManager } from "../overlay/overlay-manager.js";
import { createOverlayFrame } from "../overlay/create-overlay-frame.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { toPublicError } from "./controller-errors.js";
import { createEmitter } from "./emitter.js";

// Longer than the engine's worst case for E1: 3 attempts of 10 s plus backoff.
export const SESSION_INIT_TIMEOUT_MS = 45_000;
const OVERLAY_EXPECT_TIMEOUT_MS = 10_000;

interface SessionPage {
  publishableKey: string;
  apiBaseUrl: string;
  locale: string;
}

// The two requests that differ by kind of session: the init that carries the credential, and the snapshots that follow.
interface SessionKind<TCredential, TSnapshot> {
  init(
    link: ControllerLink,
    payload: SessionPage & TCredential,
    options: { signal: AbortSignal | undefined; timeoutMs: number },
  ): Promise<TSnapshot>;
  listen(link: ControllerLink, listener: (snapshot: TSnapshot) => void): void;
}

export async function startSession<
  TCredential,
  TSnapshot extends { id: string; state: SessionState },
>(
  // `locale` goes to the backend; `requestedLocale` is the merchant's own choice, which the UI resolves itself.
  page: SessionPage & { requestedLocale?: string | undefined },
  credential: TCredential,
  signal: AbortSignal | undefined,
  kind: SessionKind<TCredential, TSnapshot>,
) {
  const { requestedLocale, ...sessionPage } = page;
  let frame;
  try {
    frame = await createControllerFrame(signal);
  } catch (error) {
    throw toPublicError(error);
  }
  const link = createControllerLink(frame.port);
  // A lost frame answers nothing: closing its link rejects every request that waits on it, at once.
  void frame.lost.then(() => {
    link.close();
  });
  // The flows that may move the page or show an overlay: the merchant's calls, counted, and the controller's own wallet flow,
  // a flag (the core runs one at a time, and an `ended` that no `started` preceded cannot take the count below zero).
  let flows = 0;
  let isWalletFlow = false;
  const hasFlow = (): boolean => flows > 0 || isWalletFlow;
  // SECURITY: the controller may only move the page while a flow is active; the loader re-checks the URL.
  link.handle("navigate.request", ({ url }) => {
    const target = hasFlow()
      ? parseNavigableUrl(url, { isLocalHttpAllowed: __OP_ALLOW_LOCAL_API__ })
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
  // The controller's own flow (a wallet sheet's payment) counts like a merchant call.
  link.on("wallet.flow", ({ state }) => {
    isWalletFlow = state === "started";
    if (!hasFlow()) overlay.release();
  });
  let snapshot: Readonly<TSnapshot>;
  try {
    snapshot = Object.freeze(
      await kind.init(
        link,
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
  let isDestroyed = false;
  let previous = snapshot;
  // The mirror is assigned before any listener runs, so every listener reads the snapshot that caused it.
  kind.listen(link, (next) => {
    if (isDestroyed) return;
    previous = snapshot;
    snapshot = Object.freeze(next);
    subscribers.emit(undefined);
  });

  return {
    link,
    controllerId: frame.controllerId,
    presentation,
    subscribers,
    snapshot: () => snapshot,
    previous: () => previous,
    isDestroyed: () => isDestroyed,
    hasFlow,
    isWalletFlow: () => isWalletFlow,
    // The hidden frame is gone (`<body>` replaced, say): `end` runs once the pending requests have been rejected.
    onLost: (end: () => void): void => {
      void frame.lost.then(end);
    },
    // Runs one flow that may show an overlay or move the page; the overlay goes with it, also on an RPC timeout.
    withFlow: async <T>(run: () => Promise<T>): Promise<T> => {
      flows += 1;
      try {
        return await run();
      } finally {
        flows -= 1;
        if (!hasFlow()) overlay.release();
      }
    },
    // Teardown first, each step guarded: one that throws must not leak the controller frame or skip the rest.
    destroy: (teardown: () => void) => {
      isDestroyed = true;
      try {
        try {
          teardown();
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
        }
      }
    },
  };
}

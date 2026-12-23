// NextActionHost for the controller: navigation through the loader, device data collection in a hidden nested frame.
import type {
  ClockPort,
  DdcOutcome,
  NavigationReason,
  NextActionHost,
} from "@openpurchase/core/ports";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import {
  BACKEND_MESSAGE_MAX_BYTES,
  backendWireMessageSchema,
  redirectWireSchema,
  THREE_DS_METHOD_MESSAGE_MAX_BYTES,
  threeDsMethodMessageSchema,
} from "../../shared/protocol/messages/backend-redirect.js";
import { listenToForeignWindow } from "../../shared/protocol/foreign-window.js";
import type { createHostLink } from "../../shared/host-link/links.js";
import { createHiddenIframe, createRejectionReporter, runHiddenFrame } from "./hidden-frame.js";

const NAVIGATE_TIMEOUT_MS = 5000;
const DDC_MESSAGE_MAX_BYTES = 8192;

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function createNextActionHost(dependencies: {
  link: Pick<ReturnType<typeof createHostLink>, "request">;
  clock: ClockPort;
  logger: Logger;
  sdkOrigin: string;
}): NextActionHost {
  const { link, clock, logger, sdkOrigin } = dependencies;

  return {
    async navigate(url: string, reason: NavigationReason) {
      try {
        const answer = await link.request(
          "navigate.request",
          { url, reason },
          { timeoutMs: NAVIGATE_TIMEOUT_MS },
        );
        return { accepted: answer.accepted };
      } catch {
        return { accepted: false };
      }
    },

    runDdc(url, { timeoutMs, signal }) {
      if (signal.aborted) return Promise.resolve<DdcOutcome>({ kind: "aborted" });
      const origin = originOf(url);
      if (origin === undefined) return Promise.resolve<DdcOutcome>({ kind: "frame_error" });
      // SECURITY: a frame on the SDK origin would share the controller's origin and its credential.
      if (origin === sdkOrigin) {
        logger.log(
          "security.url_rejected",
          { context: safe("ddc_iframe"), reason: safe("sdk_origin") },
          "WARN",
        );
        return Promise.resolve<DdcOutcome>({ kind: "frame_error" });
      }

      return new Promise<DdcOutcome>((resolve) => {
        const run = new AbortController();
        const iframe = createHiddenIframe();

        const finish = (outcome: DdcOutcome): void => {
          if (run.signal.aborted) return;
          run.abort();
          clock.clearTimeout(timer);
          signal.removeEventListener("abort", handleAbort);
          iframe.remove();
          resolve(outcome);
        };
        const handleAbort = (): void => {
          finish({ kind: "aborted" });
        };

        iframe.addEventListener("error", () => {
          finish({ kind: "frame_error" });
        });
        signal.addEventListener("abort", handleAbort);
        const timer = clock.setTimeout(() => {
          finish({ kind: "timeout" });
        }, timeoutMs);

        // The window exists once attached; the listener is ready before any page can post.
        document.body.append(iframe);
        listenToForeignWindow({
          source: iframe.contentWindow,
          origins: [origin],
          schema: redirectWireSchema,
          maxBytes: DDC_MESSAGE_MAX_BYTES,
          signal: run.signal,
          onMessage: ({ next_action: action }) => {
            finish({ kind: "message", redirectMode: action.redirect_mode, url: action.url });
          },
          onReject: createRejectionReporter(logger, "ddc", "ddc_message"),
        });
        iframe.setAttribute("src", url);
      });
    },

    async runThreeDsMethod({ url, fieldName, value, completion }, { timeoutMs, signal }) {
      const origin = originOf(url);
      if (origin === undefined) return { kind: "frame_error" };
      const outcome = await runHiddenFrame(
        { clock, logger, sdkOrigin },
        {
          url,
          form: { fieldName, value },
          completion:
            completion === "message"
              ? {
                  kind: "message",
                  schema: threeDsMethodMessageSchema,
                  // SECURITY: the method page's own origin; the window check is the frame's.
                  origins: [origin],
                  maxBytes: THREE_DS_METHOD_MESSAGE_MAX_BYTES,
                }
              : { kind: "load" },
          channel: "three_ds_method",
          timeoutMs,
          signal,
        },
      );
      // The message's content does not matter, only that the page posted one.
      return outcome.kind === "message" ? { kind: "completed" } : outcome;
    },

    async runAuthorize({ url, messageOrigins }, { timeoutMs, signal }) {
      const outcome = await runHiddenFrame(
        { clock, logger, sdkOrigin },
        {
          url,
          completion: {
            kind: "message",
            schema: backendWireMessageSchema,
            origins: messageOrigins,
            maxBytes: BACKEND_MESSAGE_MAX_BYTES,
          },
          channel: "three_ds_authorize",
          timeoutMs,
          signal,
        },
      );
      if (outcome.kind === "message") return { kind: "message", message: outcome.data };
      // A `load` completion is never requested here.
      return outcome.kind === "completed" ? { kind: "frame_error" } : outcome;
    },
  };
}

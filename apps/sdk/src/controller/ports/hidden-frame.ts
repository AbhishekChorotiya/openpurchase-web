// Shared runner for the controller's hidden frames: 3DS method, hidden authorize and hidden_iframe steps.
import type { ClockPort } from "@openpurchase/core/ports";
import { type Logger, safe } from "@openpurchase/core/telemetry";
import type * as z from "zod/mini";

import {
  type ForeignRejection,
  listenToForeignWindow,
} from "../../shared/protocol/foreign-window.js";
import { frameUrlRejection } from "../../shared/url/frame-url.js";
import { randomHex } from "../../shared/random-hex.js";

export type HiddenFrameOutcome<T> =
  // The frame loaded (completion `load`).
  | { readonly kind: "completed" }
  | { readonly kind: "message"; readonly data: T }
  | { readonly kind: "timeout" }
  | { readonly kind: "frame_error" }
  | { readonly kind: "aborted" };

export interface HiddenFrameOptions<S extends z.ZodMiniType> {
  readonly url: string;
  // POST `{ [fieldName]: value }` to `url` from a form targeting the frame; without it the frame loads `url` with a GET.
  readonly form?: { readonly fieldName: string; readonly value: string };
  readonly completion:
    | { readonly kind: "load" }
    | {
        readonly kind: "message";
        readonly schema: S;
        readonly origins: readonly string[];
        readonly maxBytes: number;
      };
  // Telemetry label for rejected URLs and messages; never a value from the backend.
  readonly channel: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

// Not a real navigation: the empty frame every new iframe starts with.
function isInitialBlank(iframe: HTMLIFrameElement): boolean {
  try {
    return iframe.contentWindow?.location.href === "about:blank";
  } catch {
    // A cross-origin window refuses the read: the frame has navigated to the real page.
    return false;
  }
}

// SECURITY: forms for the page's auto-submit; never popups or top navigation.
const HIDDEN_FRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms";
const HIDDEN_FRAME_STYLE = "position:absolute;width:0;height:0;border:0;visibility:hidden";

// An invisible, sandboxed, non-focusable iframe; the caller attaches it and sets its `src` or form target.
export function createHiddenIframe(): HTMLIFrameElement {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", HIDDEN_FRAME_SANDBOX);
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("tabindex", "-1");
  iframe.setAttribute("title", "");
  iframe.style.cssText = HIDDEN_FRAME_STYLE;
  return iframe;
}

// Logs each distinct rejection reason once per frame run.
export function createRejectionReporter(
  logger: Logger,
  channel: string,
  type: string,
): (reason: ForeignRejection) => void {
  const reported = new Set<ForeignRejection>();
  return (reason) => {
    if (reported.has(reason)) return;
    reported.add(reason);
    logger.log(
      "security.message_rejected",
      { channel: safe(channel), type: safe(type), reason: safe(reason) },
      "WARN",
    );
  };
}

// POSTs `{ [fieldName]: value }` to `url` from a hidden form targeting the named frame.
function submitFormInto(
  form: HTMLFormElement,
  frameName: string,
  url: string,
  data: { readonly fieldName: string; readonly value: string },
): void {
  form.method = "post";
  form.action = url;
  form.target = frameName;
  form.hidden = true;
  form.setAttribute("rel", "noreferrer");
  const field = document.createElement("input");
  field.type = "hidden";
  field.name = data.fieldName;
  field.value = data.value;
  form.append(field);
  // Attached first: a form outside the document may not submit in Firefox.
  document.body.append(form);
  form.submit();
}

// SECURITY: armed only after the navigation started, so the frame's initial about:blank load never completes the step.
function armLoadCompletion(iframe: HTMLIFrameElement, onCompleted: () => void): void {
  iframe.addEventListener("load", () => {
    if (!isInitialBlank(iframe)) onCompleted();
  });
}

export function runHiddenFrame<S extends z.ZodMiniType>(
  dependencies: { clock: ClockPort; logger: Logger; sdkOrigin: string },
  options: HiddenFrameOptions<S>,
): Promise<HiddenFrameOutcome<z.output<S>>> {
  const { clock, logger, sdkOrigin } = dependencies;
  const { url, form: formData, completion, channel, timeoutMs, signal } = options;
  type Outcome = HiddenFrameOutcome<z.output<S>>;
  if (signal.aborted) return Promise.resolve<Outcome>({ kind: "aborted" });
  // SECURITY: defence in depth next to core's URL policy; a frame on the SDK origin would share
  // the controller's origin and its credential.
  const rejection = frameUrlRejection(url, sdkOrigin);
  if (rejection !== undefined) {
    logger.log(
      "security.url_rejected",
      { context: safe(channel), reason: safe(rejection) },
      "WARN",
    );
    return Promise.resolve<Outcome>({ kind: "frame_error" });
  }

  return new Promise<Outcome>((resolve) => {
    const run = new AbortController();
    const iframe = createHiddenIframe();
    const frameName = `op-hf-${randomHex(8)}`;
    const form = formData ? document.createElement("form") : undefined;

    const finish = (outcome: Outcome): void => {
      if (run.signal.aborted) return;
      run.abort();
      clock.clearTimeout(timer);
      signal.removeEventListener("abort", handleAbort);
      form?.remove();
      iframe.remove();
      resolve(outcome);
    };
    const handleAbort = (): void => {
      finish({ kind: "aborted" });
    };

    iframe.name = frameName;
    iframe.addEventListener("error", () => {
      finish({ kind: "frame_error" });
    });
    signal.addEventListener("abort", handleAbort);
    const timer = clock.setTimeout(() => {
      finish({ kind: "timeout" });
    }, timeoutMs);

    document.body.append(iframe);
    // The window exists once attached; the listener is ready before any page can post.
    if (completion.kind === "message") {
      listenToForeignWindow({
        source: iframe.contentWindow,
        origins: completion.origins,
        schema: completion.schema,
        maxBytes: completion.maxBytes,
        signal: run.signal,
        onMessage: (data) => {
          finish({ kind: "message", data });
        },
        onReject: createRejectionReporter(logger, channel, "frame_message"),
      });
    }

    if (form && formData) submitFormInto(form, frameName, url, formData);
    else iframe.setAttribute("src", url);
    // SECURITY: keep this after the submit or `src` above; see armLoadCompletion.
    if (completion.kind === "load") {
      armLoadCompletion(iframe, () => {
        finish({ kind: "completed" });
      });
    }
  });
}

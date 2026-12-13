// The third-party frame inside the overlay: listener armed on its window before anything is loaded into it.
import type { BackendMessage } from "@openpurchase/core/ports";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  BACKEND_MESSAGE_MAX_BYTES,
  backendWireMessageSchema,
} from "../shared/protocol/messages/backend-redirect.js";
import { listenToForeignWindow } from "../shared/protocol/foreign-window.js";
import { randomHex } from "../shared/random-hex.js";

export interface NestedFrameProps {
  readonly title: string;
  /** Exact origins a backend message may come from. */
  readonly origins: readonly string[];
  /** Loads the page into the frame (navigates it or posts a form to it); false when it refused the URL. */
  readonly load: (frame: HTMLIFrameElement, frameName: string) => boolean;
  readonly onMessage: (message: BackendMessage) => void;
  readonly onLoadRefused: () => void;
}

/** What the overlay hands a frame view: the backend message it waits for, and the refusal path. */
export interface FrameViewProps<View> {
  readonly view: View;
  readonly onMessage: (message: BackendMessage) => void;
  readonly onLoadRefused: () => void;
}

export function NestedFrame({ title, origins, load, onMessage, onLoadRefused }: NestedFrameProps) {
  const [frameName] = useState(() => `op-nf-${randomHex(8)}`);
  const ref = useRef<HTMLIFrameElement>(null);
  // Latest callbacks without restarting the frame when a parent re-renders.
  const handleMessage = useEffectEvent(onMessage);
  const loadFrame = useEffectEvent(load);
  const refuseLoad = useEffectEvent(onLoadRefused);

  useEffect(() => {
    const frame = ref.current;
    if (!frame?.contentWindow) return;
    const run = new AbortController();
    // SECURITY: the source window is captured before the frame navigates; only it and the given origins count.
    listenToForeignWindow({
      source: frame.contentWindow,
      origins,
      schema: backendWireMessageSchema,
      maxBytes: BACKEND_MESSAGE_MAX_BYTES,
      signal: run.signal,
      onMessage: handleMessage,
    });
    // The listener is armed above, so a page that posts at once is not missed.
    if (!loadFrame(frame, frameName)) refuseLoad();
    return () => {
      run.abort();
    };
  }, [frameName, origins]);

  return (
    <iframe
      ref={ref}
      name={frameName}
      title={title}
      // SECURITY: forms and scripts for the ACS page; never popups or top navigation.
      sandbox="allow-scripts allow-same-origin allow-forms"
      allow=""
      referrerPolicy="no-referrer"
      className="h-full w-full border-0 bg-surface"
    />
  );
}

// The frame redirect: a nested frame that loads the redirect URL and waits for the backend's message.
import type { NextActionView } from "@openpurchase/core/ports";

import { useMessage } from "../shared/i18n/provider.jsx";
import { type FrameViewProps, NestedFrame } from "./nested-frame.jsx";
import { navigateFrameTo } from "./post-form.js";

type RedirectView = Extract<NextActionView, { type: "redirect" }>;

export function RedirectFrame({ view, onMessage, onLoadRefused }: FrameViewProps<RedirectView>) {
  const text = useMessage();
  return (
    <NestedFrame
      title={text("overlay.frame.redirect")}
      origins={view.messageOrigins}
      load={(frame) => navigateFrameTo(frame, view.url)}
      onMessage={onMessage}
      onLoadRefused={onLoadRefused}
    />
  );
}

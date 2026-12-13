// The 3DS challenge: a nested frame that receives the creq through an auto-posted form.
import type { NextActionView } from "@openpurchase/core/ports";
import { revealSensitive } from "@openpurchase/core/lib";

import { useMessage } from "../shared/i18n/provider.jsx";
import { type FrameViewProps, NestedFrame } from "./nested-frame.jsx";
import { postFormToFrame } from "./post-form.js";

type ChallengeView = Extract<NextActionView, { type: "three_ds_challenge" }>;

export function ThreeDsChallengeFrame({
  view,
  onMessage,
  onLoadRefused,
}: FrameViewProps<ChallengeView>) {
  const text = useMessage();
  const { url, fieldName, value } = view.request;
  return (
    <NestedFrame
      title={text("overlay.frame.three_ds_challenge")}
      origins={view.messageOrigins}
      load={(frame) =>
        postFormToFrame({ url, fieldName, value: revealSensitive(value), target: frame.name })
      }
      onMessage={onMessage}
      onLoadRefused={onLoadRefused}
    />
  );
}

// The frames' presentation queue: merges each update and applies them one after another.
import { configureLocale } from "../i18n/intl.js";
import { mergePresentation, type PresentationPayload } from "../i18n/presentation.js";
import { createDeferred } from "./deferred.js";
import { type AppliedAreas, createPresentationApplier } from "./presentation-apply.js";
import type { ThemeApplier } from "../theme/theme-applier.js";

export interface PresentationQueueHooks {
  /** Loads the theme chunk and builds the applier; the frame starts the `import()` itself so it downloads in parallel. */
  createTheme: () => Promise<ThemeApplier>;
  /** Called with the issue names after each apply. */
  onIssues: (issues: string[]) => void;
  /** Called after each apply, once the issues are reported. */
  onApplied: () => void;
}

export interface PresentationQueue {
  schedule: (received: PresentationPayload, isConfigure: boolean) => void;
  /** Settles after the first presentation has been applied. */
  hasFirstApplied: Promise<void>;
}

/** A configure replaces the whole presentation, so it changes every area; an update changes only the keys it carries. */
export function changedAreas(received: PresentationPayload, isConfigure: boolean): AppliedAreas {
  return {
    shouldApplyLocale: isConfigure || "locale" in received || "localeOverrides" in received,
    shouldApplyTheme: isConfigure || "appearance" in received || "fonts" in received,
  };
}

// Updates apply one after another, so a slow catalog or font cannot be overtaken by a later change.
export function createPresentationQueue(hooks: PresentationQueueHooks): PresentationQueue {
  const applyPresentation = createPresentationApplier<PresentationPayload>({
    applyLocale: (next) => configureLocale(document, next),
    createTheme: hooks.createTheme,
  });
  const first = createDeferred();
  let presentation: PresentationPayload = {};
  let applying: Promise<void> = Promise.resolve();

  const schedule = (received: PresentationPayload, isConfigure: boolean): void => {
    presentation = isConfigure ? received : mergePresentation(presentation, received);
    const next = presentation;
    const areas = changedAreas(received, isConfigure);
    applying = applying.then(async () => {
      hooks.onIssues(await applyPresentation(next, areas));
      hooks.onApplied();
      first.resolve();
    });
  };

  return { schedule, hasFirstApplied: first.promise };
}

// Presentation plumbing shared by the element and overlay frames: the first-configure wait, locale and theme application, and warning caps.
// The frame renders after the loader's first configure; this only bounds the wait if it never comes.
export const FIRST_CONFIGURE_TIMEOUT_MS = 1000;
export const MAX_WARNINGS = 20;
export const MAX_WARNING_LENGTH = 120;

/** Which parts of a presentation a message changed and so need applying. */
export interface AppliedAreas {
  shouldApplyLocale: boolean;
  shouldApplyTheme: boolean;
}

// A failure in one part of the presentation never stops the frame; it is reported by name.
export async function attempt(run: () => Promise<string[]>, area: string): Promise<string[]> {
  try {
    return await run();
  } catch {
    return [`${area}: not applied`];
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Waits for the first applied presentation, but never longer than {@link FIRST_CONFIGURE_TIMEOUT_MS}. */
export function waitForFirstPresentation(hasFirstApplied: Promise<void>): Promise<void> {
  return Promise.race([hasFirstApplied, delay(FIRST_CONFIGURE_TIMEOUT_MS)]);
}

/** Caps the issue list and each issue the way the wire schema does. */
export function capWarnings(issues: string[]): string[] {
  return issues.slice(0, MAX_WARNINGS).map((issue) => issue.slice(0, MAX_WARNING_LENGTH));
}

/** What the applier needs of a presentation: whether it carries anything to theme. */
interface Themable {
  appearance?: unknown;
  fonts?: unknown;
}

/** What the applier needs of the theme: apply a presentation, report the names of anything it skipped. */
interface ThemeLike<P> {
  apply: (next: P) => Promise<string[]>;
}

/**
 * Applies locale and theme, collecting the name of anything that failed.
 * The frame supplies both appliers (this folder cannot import `i18n` or `theme`), and `createTheme` loads the lazy theme chunk,
 * so it runs only once something needs theming.
 */
export function createPresentationApplier<P extends Themable>(appliers: {
  applyLocale: (next: P) => Promise<string[]>;
  createTheme: () => Promise<ThemeLike<P>>;
}): (next: P, areas: AppliedAreas) => Promise<string[]> {
  let theme: ThemeLike<P> | undefined;
  return async (next, areas) => {
    const issues: string[] = [];
    if (areas.shouldApplyLocale)
      issues.push(...(await attempt(() => appliers.applyLocale(next), "i18n")));
    if (
      areas.shouldApplyTheme &&
      (theme || next.appearance !== undefined || next.fonts !== undefined)
    ) {
      issues.push(
        ...(await attempt(async () => {
          theme ??= await appliers.createTheme();
          return theme.apply(next);
        }, "appearance")),
      );
    }
    return issues;
  };
}

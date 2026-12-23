// Applies the appearance and fonts of a received presentation to a frame document.
import { applyTheme } from "./apply.js";
import { compileAppearance } from "./compile.js";
import { loadFonts, validateFonts } from "./fonts.js";

/** The part of the received presentation this module reads. */
export interface ThemeInput {
  readonly appearance?: unknown;
  readonly fonts?: unknown;
}

export interface ThemeApplier {
  /** Applies appearance and fonts; resolves with the names of dropped items. */
  apply(presentation: ThemeInput): Promise<string[]>;
}

/** Applies appearance and fonts to `targetDocument`; with nothing to apply and nothing applied before, it does no work. */
export function createThemeApplier(
  targetDocument: Document,
  fontOrigins: readonly string[],
): ThemeApplier {
  let isDirty = false;
  let faces: FontFace[] = [];
  return {
    async apply(presentation) {
      const hasContent = presentation.appearance !== undefined || presentation.fonts !== undefined;
      if (!hasContent && !isDirty) return [];
      isDirty = true;
      const compiled = compileAppearance(presentation.appearance);
      const note = applyTheme(targetDocument, compiled.sheet, compiled.variables);
      const validation = validateFonts(presentation.fonts, fontOrigins);
      const loaded = await loadFonts(targetDocument, validation.fonts, faces);
      faces = loaded.faces;
      return [...compiled.issues, ...(note ? [note] : []), ...validation.issues, ...loaded.failed];
    },
  };
}

// Applies a compiled theme to a document through one adopted stylesheet, with a token-only fallback.
const FALLBACK_NOTE = "constructable stylesheets are not supported, only token overrides apply";

interface Applied {
  sheet?: CSSStyleSheet;
  fallbackNames: Set<string>;
}

const applied = new WeakMap<Document, Applied>();

/**
 * Replaces the document's theme sheet with `text`. Without constructable stylesheets only `variables` are set,
 * through the CSSOM (allowed under `style-src 'self'`); never a `<style>` element or a style attribute.
 * Returns a note when the fallback was used.
 */
export function applyTheme(
  targetDocument: Document,
  text: string,
  variables: ReadonlyMap<string, string>,
): string | undefined {
  let state = applied.get(targetDocument);
  if (!state) {
    state = { fallbackNames: new Set() };
    applied.set(targetDocument, state);
  }
  const view = targetDocument.defaultView;
  if (
    view &&
    "replaceSync" in view.CSSStyleSheet.prototype &&
    "adoptedStyleSheets" in targetDocument
  ) {
    if (!state.sheet) {
      state.sheet = new view.CSSStyleSheet();
      targetDocument.adoptedStyleSheets = [...targetDocument.adoptedStyleSheets, state.sheet];
    }
    state.sheet.replaceSync(text);
    return undefined;
  }
  const style = targetDocument.documentElement.style;
  for (const name of state.fallbackNames) if (!variables.has(name)) style.removeProperty(name);
  state.fallbackNames = new Set(variables.keys());
  for (const [name, value] of variables) style.setProperty(name, value);
  return FALLBACK_NOTE;
}

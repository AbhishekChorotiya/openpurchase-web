// What the element, form, payment and overlay frames do first: each opens its link to the merchant page and its link to the
// controller.
import type { ThemeApplier } from "../theme/theme-applier.js";
import { setDocumentLocale } from "../i18n/resolve.js";
import type { FrameBootParams } from "../protocol/boot-params.js";
import { acceptHostLink, connectToController } from "../protocol/handshake.js";

export interface FrameLinks {
  readonly hostPort: MessagePort;
  readonly controllerPort: MessagePort;
  /** The theme chunk downloads from the moment the links open; this awaits it. */
  readonly createTheme: () => Promise<ThemeApplier>;
}

/** The right lang and dir before the first paint, the theme chunk in parallel with the links, then both links. */
export async function openFrameLinks(boot: FrameBootParams): Promise<FrameLinks> {
  if (boot.locale) setDocumentLocale(document, boot.locale);
  // The theme chunk is awaited only when something needs theming.
  const themeModule = import("../theme/theme-applier.js");
  const createTheme = async (): Promise<ThemeApplier> =>
    (await themeModule).createThemeApplier(document, __OP_FONT_ORIGINS__);
  // One after the other, the controller last, and nothing awaited after it: its port comes back started and the controller posts at
  // once, so the caller must listen in this same task. The host port is not started yet and keeps what the loader posts meanwhile.
  const hostPort = await acceptHostLink(boot);
  const controllerPort = await connectToController(boot, { sdkOrigin: location.origin });
  return { hostPort, controllerPort, createTheme };
}

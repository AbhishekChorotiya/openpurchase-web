// Wire shape of the presentation options (appearance, fonts, locale, overrides) the loader sends to frames.
import * as z from "zod/mini";

// SECURITY: deliberately loose; the frames are the trust boundary and validate every field before use.
// The loader's own gate keeps the options under `PRESENTATION_MAX_BYTES`, so the receiver never drops a valid one.
export const presentationSchema = z.looseObject({});

export const PRESENTATION_MAX_BYTES = 32 * 1024;

// Validates OP_* build env vars with zod and produces the Vite `define` map for all SDK runtimes.
import { z } from "zod";

import jsPkg from "@openpurchase/js/package.json" with { type: "json" };

const httpsUrl = z
  .url({ protocol: /^https?$/ })
  .refine((value) => value.startsWith("https:") || isLocalhost(new URL(value).origin), {
    message: "must be https (http is allowed only for localhost)",
  })
  // Build values ship in the public bundle; `fetch` also rejects URLs with credentials.
  .refine((value) => !new URL(value).username && !new URL(value).password, {
    message: "must not contain credentials",
  });
const httpsOrigin = httpsUrl.transform((value) => new URL(value).origin);

// Font files are fetched by the frames, so a font origin is a place card input could be leaked to by font-per-character tricks:
// the defaults are third-party font CDNs only, and a self-hosted origin added here is trusted with that.
const fontOrigin = z
  .url({ protocol: /^https$/ })
  .refine((value) => !new URL(value).username && !new URL(value).password, {
    message: "must not contain credentials",
  })
  .transform((value) => new URL(value).origin);

const buildConfigSchema = z.object({
  OP_SDK_ORIGIN: httpsOrigin,
  OP_API_ORIGINS: z
    .string()
    .transform((value, ctx) => {
      try {
        return JSON.parse(value);
      } catch {
        ctx.addIssue({ code: "custom", message: "must be JSON" });
        return z.NEVER;
      }
    })
    .pipe(
      z.strictObject({ dev: httpsOrigin, integ: httpsOrigin, snd: httpsOrigin, prd: httpsOrigin }),
    ),
  // A full URL: OTLP collectors take logs on a path such as `/v1/logs`.
  OP_FONT_ORIGINS: z
    .string()
    .transform((value, ctx) => {
      try {
        return JSON.parse(value);
      } catch {
        ctx.addIssue({ code: "custom", message: "must be a JSON array of https origins" });
        return z.NEVER;
      }
    })
    .pipe(z.array(fontOrigin).max(16)),
  // Google Pay shows its real sheet only when this is `production` and the key is a production key (m3 decision 8).
  OP_WALLET_ENVIRONMENT: z.enum(["production", "test"]).default("test"),
  OP_TELEMETRY_ENDPOINT: z.union([z.literal(""), httpsUrl]).default(""),
});

// Where `ElementsOptions.fonts[].src` may point, in every build unless `OP_FONT_ORIGINS` overrides it.
const DEFAULT_FONT_ORIGINS = JSON.stringify([
  "https://fonts.gstatic.com",
  "https://fonts.bunny.net",
]);

const DEVELOPMENT_DEFAULTS = {
  OP_SDK_ORIGIN: "http://localhost:9050",
  OP_API_ORIGINS: JSON.stringify({
    dev: "https://integ-api.hyperswitch.io",
    integ: "https://integ-api.hyperswitch.io",
    snd: "https://sandbox.hyperswitch.io",
    prd: "https://api.hyperswitch.io",
  }),
};

// The `@openpurchase/js` release version; this package itself is never published or bumped.
export const VERSION = jsPkg.version;
export const OUT_DIR = `dist/v${VERSION}`;

export function sdkDefines(mode) {
  const input = {
    OP_FONT_ORIGINS: DEFAULT_FONT_ORIGINS,
    ...(mode === "production" ? process.env : { ...DEVELOPMENT_DEFAULTS, ...process.env }),
  };
  const result = buildConfigSchema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid SDK build config:\n${z.prettifyError(result.error)}`);
  }
  const config = result.data;
  return {
    __OP_VERSION__: JSON.stringify(VERSION),
    __OP_SDK_ORIGIN__: JSON.stringify(config.OP_SDK_ORIGIN),
    __OP_API_ORIGINS__: JSON.stringify(config.OP_API_ORIGINS),
    __OP_FONT_ORIGINS__: JSON.stringify(config.OP_FONT_ORIGINS),
    __OP_TELEMETRY_ENDPOINT__: JSON.stringify(config.OP_TELEMETRY_ENDPOINT),
    // Development builds accept an http://localhost `apiBaseUrl` (the playground mock backend).
    __OP_ALLOW_LOCAL_API__: JSON.stringify(mode !== "production"),
    // Only the production build can ask for the real wallet sheet; development builds always get the test one.
    __OP_WALLET_ENVIRONMENT__: JSON.stringify(
      mode === "production" ? config.OP_WALLET_ENVIRONMENT : "test",
    ),
  };
}

function isLocalhost(origin) {
  const { hostname } = new URL(origin);
  return hostname === "localhost" || hostname === "127.0.0.1";
}

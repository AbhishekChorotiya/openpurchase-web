// Values shared by the playground server, the mock backend and capture.ts.
export const MOCK_PUBLISHABLE_KEY = "pk_snd_00000000000000000000000000000000";
export const MOCK_SECRET_KEY = "snd_mockPlaygroundSecretKey0001";
export const MOCK_PROFILE_ID = "pro_mockPlayground0001";
export const MOCK_MERCHANT_ID = "merchant_mock_0001";
export const MOCK_ORGANIZATION_ID = "org_mockOrganization01";

// The folder of the recorded backend responses: the mock backend serves them and capture.ts rewrites them.
export const RECORDED_RESPONSES = new URL(
  ".",
  import.meta.resolve("@repo/recorded-responses/sdk-config-1.json"),
);

// The origins `pnpm dev:https` overrides (scripts/dev-https.js); plain `pnpm dev` uses the http defaults.
export const SDK_ORIGIN = process.env["OP_SDK_ORIGIN"] ?? "http://localhost:9050";
export const PLAYGROUND_ORIGIN = process.env["OP_PLAYGROUND_ORIGIN"] ?? "http://localhost:5252";
// The same server reached through another host name: a different origin, so the ACS and 3DS method pages are really cross-origin.
const playground = new URL(PLAYGROUND_ORIGIN);
playground.hostname = "127.0.0.1";
export const ACS_ORIGIN = playground.origin;

// The API version segment the mock serves the v2 payment-method session routes under (`pnpm dev` and the e2e run use the
// default). The SDK asks for the same segment until the sandbox says which one it serves; every other `/vN/payment-method-sessions`
// path is a bare 404, like a router with no such route.
export const PM_SESSION_PREFIX = process.env["OP_PM_SESSION_PREFIX"] ?? "v2";

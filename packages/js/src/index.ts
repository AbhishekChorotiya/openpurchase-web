// Public entry point: re-exports loadOpenPurchase, getSdkScriptUrl and the core SDK's public types.
export {
  getSdkScriptUrl,
  loadOpenPurchase,
  SDK_SCRIPT_CROSS_ORIGIN,
} from "./load-open-purchase.js";
export type { LoadOptions, ScriptOptions } from "./load-open-purchase.js";
export * from "@openpurchase/core/public";

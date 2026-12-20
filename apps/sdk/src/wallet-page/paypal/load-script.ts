// Loads PayPal's v6 core script into the wallet page's document: the one pinned URL of this build.
import { createScriptLoader } from "../runtime/load-vendor-script.js";
import { PAYPAL_SDK_URL, readPaypalApi } from "./paypal-api.js";

/** PayPal's API once the core script ran, or undefined when it is blocked, fails, takes too long or `signal` aborts. */
export const loadPaypal = createScriptLoader(PAYPAL_SDK_URL, readPaypalApi);

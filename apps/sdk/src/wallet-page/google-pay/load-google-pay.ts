// Loads Google's pay.js into the host's document. The URL is the only one the host ever loads.
import { createScriptLoader } from "../runtime/load-vendor-script.js";
import { readGoogleApi } from "./google-api.js";

const PAY_JS_URL = "https://pay.google.com/gp/p/js/pay.js";

/** Google's API once pay.js ran, or undefined when it is blocked, fails, takes too long or `signal` aborts. */
export const loadGooglePay = createScriptLoader(PAY_JS_URL, readGoogleApi);

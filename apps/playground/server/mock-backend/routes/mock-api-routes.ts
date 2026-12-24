// The mock backend's JSON API, the routes the SDK's controller frame and the merchant server call: CORS, the JSON body
// parser, then one module per route group.
import express from "express";
import type { Router } from "express";

import { SDK_ORIGIN } from "../../playground-constants.ts";
import { registerAuthenticationRoutes } from "./mock-authentication-routes.ts";
import { registerConfirmRoutes } from "./mock-confirm-routes.ts";
import { registerMerchantRoutes } from "./mock-merchant-routes.ts";
import { registerPmSessionRoutes } from "./mock-pm-session.ts";
import { registerReadRoutes } from "./mock-read-routes.ts";
import { registerWalletRoutes } from "./mock-wallet-routes.ts";

// Only these paths get CORS and the catch-all 404; everything else is the page or `/api`.
// The payment-method session routes live under another version segment (`/v2`), so they are named by their resource.
export const backendPaths = [
  "/payments",
  "/v1",
  "/poll",
  /^\/v\d+\/payment-method-sessions(?:\/.*)?$/,
];

export function registerApiRoutes(router: Router): void {
  // CORS for the SDK's controller frame, which makes the API calls.
  router.use(backendPaths, (req, res, next) => {
    if (req.get("origin") === SDK_ORIGIN) res.set("Access-Control-Allow-Origin", SDK_ORIGIN);
    if (req.method !== "OPTIONS") {
      next();
      return;
    }
    res.set({
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": req.get("access-control-request-headers") ?? "",
    });
    res.sendStatus(204);
  });
  router.use(backendPaths, express.json());
  registerPmSessionRoutes(router);
  registerMerchantRoutes(router);
  registerWalletRoutes(router);
  registerReadRoutes(router);
  registerConfirmRoutes(router);
  registerAuthenticationRoutes(router);
}

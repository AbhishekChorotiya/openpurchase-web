// What a session reads: the SDK config (E2), the payment methods list (E1) and the payment itself.
import type { Response, Router } from "express";

import { fail, findPayment, missingParam, send } from "../mock-responses.ts";
import { deriveConnectorOnly } from "../scenarios/derive-config.ts";
import { paymentElementEligibility } from "../scenarios/mock-payment-element.ts";
import { connectorsOfScenario, fixtureOfScenario, scenarioOf } from "../mock-store.ts";
import type { Payment, Recorded } from "../mock-store.ts";

const SDK_CONFIG_SLOW_MS = 3000;

// The recorded E2 lists every connector of the sandbox profile; a scenario serves the subset its card profile has.
function sdkConfigOf(payment: Payment): Recorded {
  const pair = paymentElementEligibility(payment);
  if (pair !== undefined) return pair;
  const recorded = scenarioOf(fixtureOfScenario(payment.scenario)).sdkConfig;
  const connectors = connectorsOfScenario(payment.scenario);
  return connectors === undefined ? recorded : deriveConnectorOnly(recorded, connectors);
}

function sendSdkConfig(res: Response, payment: Payment): void {
  const recorded = sdkConfigOf(payment);
  switch (payment.scenario) {
    case "sdk-config-error":
      fail(res, 500, "HE_00", "Something went wrong");
      return;
    case "sdk-config-malformed":
      res.json({});
      return;
    case "sdk-config-slow":
      setTimeout(() => {
        res.status(recorded.status).json(recorded.body);
      }, SDK_CONFIG_SLOW_MS);
      return;
    default:
      res.status(recorded.status).json(recorded.body);
  }
}

export function registerReadRoutes(router: Router): void {
  router.get("/v1/sdk/configs/:platform/sdk_config.json", (req, res) => {
    const clientSecret = req.query["client_secret"];
    if (typeof clientSecret !== "string") {
      missingParam(res, "client_secret");
      return;
    }
    const paymentId = clientSecret.split("_secret_")[0] ?? "";
    // Like the real backend, E2 does not check the secret or the expiry: any payment that exists gets the config.
    const payment = findPayment(req, res, { paymentId, clientSecret, checkSecret: false });
    if (payment === undefined) return;
    sendSdkConfig(res, payment);
  });

  router.get("/payments/:id/client", (req, res) => {
    send(
      res,
      findPayment(req, res, { paymentId: req.params.id, clientSecret: req.query["client_secret"] }),
      "paymentMethods",
    );
  });

  router.get("/payments/:id", (req, res) => {
    send(
      res,
      findPayment(req, res, { paymentId: req.params.id, clientSecret: req.query["client_secret"] }),
      "payment",
    );
  });
}

// The backend pages the SDK's frames load (3DS redirect, DDC, 3DS method, ACS, result, redirect frame); each looks the payment up by id and reads nothing else.
import { randomBytes } from "node:crypto";

import type { Request, Response, Router } from "express";

import { PLAYGROUND_ORIGIN } from "../../playground-constants.ts";
import {
  acsPage,
  ddcPage,
  ddcTimeoutPage,
  methodChoicePage,
  methodPage,
  pollStatusPage,
  redirectFramePage,
} from "../../mock-pages.ts";
import { authenticationFailed, declined, succeeded } from "../confirm/mock-outcomes.ts";
import { paymentElementScenarios } from "../scenarios/payment-element-scenarios.ts";
import { sendInvalidReturnUrl } from "../mock-responses.ts";
import { ddcModes, payments, polls, threeDsInvokeModes } from "../mock-store.ts";
import type { Outcome, Payment } from "../mock-store.ts";

// SECURITY: the mock pages only trust the payment id; where to go back to is what the confirm stored.
function returnTarget(payment: Payment, status: string): URL | undefined {
  const url = URL.parse(payment.returnUrl ?? `${PLAYGROUND_ORIGIN}/`);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") return undefined;
  url.searchParams.set("payment_id", payment.id);
  url.searchParams.set("status", status);
  url.searchParams.set("payment_intent_client_secret", payment.clientSecret);
  return url;
}

// Answers 400 and returns undefined when the payment's stored return_url is not http(s).
function returnTargetOrReject(res: Response, payment: Payment): URL | undefined {
  const target = returnTarget(payment, "succeeded");
  if (target === undefined) sendInvalidReturnUrl(res);
  return target;
}

function mockPayment(req: Request, res: Response, scenarios: string[]): Payment | undefined {
  const id = req.query["payment_id"];
  const payment = typeof id === "string" ? payments.get(id) : undefined;
  if (payment === undefined || !scenarios.includes(payment.scenario)) {
    res.status(404).type("text").send("Unknown payment");
    return undefined;
  }
  return payment;
}

// The authorize page and the result page are both backend pages that start a poll and post poll_status.
function pollPage(title: string, outcomeOf: (req: Request) => Outcome) {
  return (req: Request, res: Response): void => {
    const payment = mockPayment(req, res, threeDsInvokeModes);
    if (payment === undefined) return;
    const returnUrl = returnTargetOrReject(res, payment);
    if (returnUrl === undefined) return;
    const pollId = `poll_${randomBytes(10).toString("hex")}`;
    polls.set(pollId, { payment, outcome: outcomeOf(req), hits: 0 });
    res.type("html").send(pollStatusPage(title, { pollId, returnUrl: returnUrl.href }));
  };
}

export function registerPageRoutes(router: Router): void {
  router.get("/mock-3ds", (req, res) => {
    const payment = mockPayment(req, res, ["three-ds"]);
    if (payment === undefined) return;
    payment.confirmed = { status: "succeeded" };
    const target = returnTarget(payment, "succeeded");
    if (target === undefined) sendInvalidReturnUrl(res);
    else res.redirect(target.href);
  });

  // Mimics the backend's DDC page: it posts the redirect message to its parent with "*", like the real one.
  router.get("/mock-ddc", (req, res) => {
    const payment = mockPayment(req, res, ddcModes);
    if (payment === undefined) return;
    const target = returnTargetOrReject(res, payment);
    if (target === undefined) return;
    if (payment.scenario === "ddc-timeout") {
      res.type("html").send(ddcTimeoutPage());
      return;
    }
    payment.confirmed = { status: "succeeded" };
    const redirectMode = payment.scenario === "ddc-required" ? "required" : "if_required";
    const message = {
      next_action: { type: "redirect_to_url", url: target.href, redirect_mode: redirectMode },
    };
    res.type("html").send(ddcPage(message));
  });

  // The 3DS method, ACS and result pages; each looks the payment up by id and reads nothing else.
  router.all("/mock-3ds-method", (req, res) => {
    if (mockPayment(req, res, [...threeDsInvokeModes, "hidden-iframe"]) === undefined) return;
    res.type("html").send(methodPage());
  });

  router.all("/mock-acs", (req, res) => {
    const payment = mockPayment(req, res, threeDsInvokeModes);
    if (payment === undefined) return;
    res.type("html").send(
      acsPage({
        paymentId: payment.id,
        resultUrl: `${PLAYGROUND_ORIGIN}/mock-3ds-result`,
        isRogue: payment.scenario === "three-ds-invoke-acs-poll",
      }),
    );
  });

  router.get(
    "/mock-3ds-authorize",
    pollPage("mock 3DS authorize", () => succeeded),
  );
  router.get(
    "/mock-3ds-result",
    pollPage("mock 3DS result", (req) =>
      req.query["outcome"] === "failed" ? authenticationFailed : succeeded,
    ),
  );

  // A non-card method's redirect (payment element scenarios): the page offers the outcomes, the result route settles.
  router.get("/mock-method", (req, res) => {
    const payment = mockPayment(req, res, [...paymentElementScenarios.keys()]);
    if (payment === undefined) return;
    const type = req.query["type"];
    if (typeof type !== "string") {
      res.status(400).type("text").send("Missing type");
      return;
    }
    const query = `payment_id=${encodeURIComponent(payment.id)}`;
    res.type("html").send(
      methodChoicePage({
        type,
        approveUrl: `/mock-method/result?${query}&outcome=succeeded`,
        declineUrl: `/mock-method/result?${query}&outcome=failed`,
      }),
    );
  });

  router.get("/mock-method/result", (req, res) => {
    const payment = mockPayment(req, res, [...paymentElementScenarios.keys()]);
    if (payment === undefined) return;
    const isDeclined = req.query["outcome"] === "failed";
    const target = returnTarget(payment, isDeclined ? "failed" : "succeeded");
    if (target === undefined) {
      sendInvalidReturnUrl(res);
      return;
    }
    payment.confirmed = isDeclined ? declined : succeeded;
    res.redirect(target.href);
  });

  router.get("/mock-redirect-frame", (req, res) => {
    const payment = mockPayment(req, res, ["iframe-redirect", "redirect-inside-popup"]);
    if (payment === undefined) return;
    const target = returnTargetOrReject(res, payment);
    if (target === undefined) return;
    payment.confirmed = succeeded;
    res.type("html").send(redirectFramePage(target.href));
  });
}

// What a confirm (or a finished poll) reports, per scenario.
import { ACS_ORIGIN, PLAYGROUND_ORIGIN } from "../../playground-constants.ts";
import { ddcModes, threeDsInvokeModes } from "../mock-store.ts";
import type { Outcome, Payment } from "../mock-store.ts";

// Base64url of `{"mock":"method"}`.
const MOCK_3DS_METHOD_DATA = "eyJtb2NrIjoibWV0aG9kIn0";
const MOCK_DIRECTORY_SERVER_ID = "A000000003";
const MOCK_3DS_MESSAGE_VERSION = "2.2.0";
const DDC_TIMEOUT_MS = 1000;

export const succeeded: Outcome = { status: "succeeded" };
export const authenticationFailed: Outcome = {
  status: "failed",
  error_code: "authentication_failed",
  error_message: "3DS authentication failed",
};

const requiresCustomerAction = (nextAction: Record<string, unknown>): Outcome => ({
  status: "requires_customer_action",
  next_action: nextAction,
});

export const declined: Outcome = {
  status: "failed",
  error_code: "mock_declined",
  error_message: "The payment was declined",
};

const redirectOutcome = (pageQuery: string): Outcome =>
  requiresCustomerAction({
    type: "redirect_to_url",
    redirect_to_url: `${PLAYGROUND_ORIGIN}/mock-3ds?${pageQuery}`,
  });

function threeDsInvokeOutcome(payment: Payment, pageQuery: string): Outcome {
  return requiresCustomerAction({
    type: "three_ds_invoke",
    three_ds_data: {
      three_ds_authentication_url: `${PLAYGROUND_ORIGIN}/payments/${payment.id}/3ds/authentication`,
      three_ds_authorize_url: `${PLAYGROUND_ORIGIN}/mock-3ds-authorize?${pageQuery}`,
      three_ds_method_details: {
        three_ds_method_data_submission: true,
        three_ds_method_data: MOCK_3DS_METHOD_DATA,
        three_ds_method_url: `${ACS_ORIGIN}/mock-3ds-method?${pageQuery}`,
        three_ds_method_key: "threeDSMethodData",
        consume_post_message_for_three_ds_method_completion: true,
      },
      poll_config: { delay_in_secs: 1, frequency: 5 },
      message_version: MOCK_3DS_MESSAGE_VERSION,
      directory_server_id: MOCK_DIRECTORY_SERVER_ID,
    },
  });
}

const hiddenIframeOutcome = (pageQuery: string): Outcome =>
  requiresCustomerAction({
    type: "invoke_hidden_iframe",
    iframe_data: {
      three_ds_method_url: `${ACS_ORIGIN}/mock-3ds-method?${pageQuery}`,
      three_ds_method_data_submission: true,
      three_ds_method_data: MOCK_3DS_METHOD_DATA,
      method_key: "threeDSMethodData",
      directory_server_id: MOCK_DIRECTORY_SERVER_ID,
      message_version: MOCK_3DS_MESSAGE_VERSION,
    },
  });

const iframeRedirectOutcome = (pageQuery: string): Outcome => ({
  status: "requires_customer_action",
  is_iframe_redirection_enabled: true,
  next_action: {
    type: "redirect_to_url",
    redirect_to_url: `${PLAYGROUND_ORIGIN}/mock-redirect-frame?${pageQuery}`,
  },
});

// What the backend answers since it names the framed redirect: the same page, with the URL it returns to.
const redirectInsidePopupOutcome = (payment: Payment, pageQuery: string): Outcome => ({
  status: "requires_customer_action",
  is_iframe_redirection_enabled: true,
  next_action: {
    type: "redirect_inside_popup",
    popup_url: `${PLAYGROUND_ORIGIN}/mock-redirect-frame?${pageQuery}`,
    redirect_response_url: `${PLAYGROUND_ORIGIN}/payments/${payment.id}/mock_merchant/redirect/response/mock`,
  },
});

const ddcOutcome = (payment: Payment, pageQuery: string): Outcome =>
  requiresCustomerAction({
    type: "invoke_ddc",
    ddc_data: {
      iframe_url: `${PLAYGROUND_ORIGIN}/mock-ddc?${pageQuery}&mode=${payment.scenario}`,
      timeout_ms: DDC_TIMEOUT_MS,
    },
  });

/** A non-card confirm of a payment element scenario: the customer is sent to the mock page of the method. */
export const methodRedirectOutcome = (payment: Payment, methodType: string): Outcome =>
  requiresCustomerAction({
    type: "redirect_to_url",
    redirect_to_url: `${PLAYGROUND_ORIGIN}/mock-method?payment_id=${encodeURIComponent(payment.id)}&type=${encodeURIComponent(methodType)}`,
  });

// The scenario implies the confirm result: the `three-ds` one asks for a customer action.
export function outcomeOf(payment: Payment): Outcome {
  const pageQuery = `payment_id=${encodeURIComponent(payment.id)}`;
  if (payment.scenario === "three-ds") return redirectOutcome(pageQuery);
  if (threeDsInvokeModes.includes(payment.scenario))
    return threeDsInvokeOutcome(payment, pageQuery);
  if (payment.scenario === "hidden-iframe") return hiddenIframeOutcome(pageQuery);
  if (payment.scenario === "iframe-redirect") return iframeRedirectOutcome(pageQuery);
  if (payment.scenario === "redirect-inside-popup")
    return redirectInsidePopupOutcome(payment, pageQuery);
  if (ddcModes.includes(payment.scenario)) return ddcOutcome(payment, pageQuery);
  return { status: "succeeded" };
}

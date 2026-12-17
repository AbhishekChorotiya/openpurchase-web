// Implements OpenPurchase.retrievePayment(): asks a throwaway controller frame for the payment's status, then removes it.
import type { OpenPurchase, RetrievePaymentResult } from "@openpurchase/core/public";
import { createControllerLink } from "../../shared/host-link/links.js";
import { createControllerFrame } from "../frames/create-controller-frame.js";
import { toErrorResult } from "./controller-errors.js";
import { pickCredential } from "./pick-credential.js";

// Longer than the engine's worst case for E5: 3 attempts of 10 s plus backoff.
const RETRIEVE_TIMEOUT_MS = 45_000;

export async function retrievePayment(
  page: {
    publishableKey: string;
    apiBaseUrl: string;
    locale: string;
    requestedLocale?: string | undefined;
  },
  options: Parameters<OpenPurchase["retrievePayment"]>[0],
): Promise<RetrievePaymentResult> {
  const clientSecret = "clientSecret" in options ? options.clientSecret : undefined;
  const sdkAuthorization = "sdkAuthorization" in options ? options.sdkAuthorization : undefined;
  const credential = pickCredential("retrievePayment", { clientSecret, sdkAuthorization });
  let frame;
  try {
    frame = await createControllerFrame(undefined);
  } catch (error) {
    return toErrorResult(error);
  }
  const link = createControllerLink(frame.port);
  try {
    // SECURITY: the credential crosses once, to this frame only; the frame is removed in `finally`.
    return await link.request(
      "payment.retrieve",
      // Named fields only: the request schema is strict, and the page also carries the requested UI locale.
      {
        publishableKey: page.publishableKey,
        apiBaseUrl: page.apiBaseUrl,
        locale: page.locale,
        ...credential,
      },
      { timeoutMs: RETRIEVE_TIMEOUT_MS },
    );
  } catch (error) {
    return toErrorResult(error);
  } finally {
    link.close();
    frame.remove();
  }
}

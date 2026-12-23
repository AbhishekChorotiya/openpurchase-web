// Host-link handler for payment.retrieve: reads a payment's status through E5 for a throwaway controller frame.
import type { RetrievePaymentResult } from "@openpurchase/core/public";
import type { RetrievePaymentConfig } from "@openpurchase/core/session";

import { assertAllowedApiOrigin } from "./assert-allowed-api-origin.js";

interface RetrieveRequest {
  publishableKey: string;
  clientSecret?: string | undefined;
  sdkAuthorization?: string | undefined;
  apiBaseUrl: string;
  locale: string;
}

export function createPaymentRetrieveHandler(dependencies: {
  /** Throws when this frame already took a credential (session.init or an earlier retrieve). */
  claimCredential: () => void;
  isAllowedApiOrigin: (url: string) => boolean;
  base: Pick<RetrievePaymentConfig, "client" | "ports" | "nextId" | "logger">;
  retrieve: (config: RetrievePaymentConfig) => Promise<RetrievePaymentResult>;
}): (request: RetrieveRequest) => Promise<RetrievePaymentResult> {
  return (request) => {
    dependencies.claimCredential();
    assertAllowedApiOrigin(request.apiBaseUrl, "retrievePayment", dependencies.isAllowedApiOrigin);
    return dependencies.retrieve({
      ...dependencies.base,
      publishableKey: request.publishableKey,
      credential: {
        clientSecret: request.clientSecret,
        sdkAuthorization: request.sdkAuthorization,
      },
      apiBaseUrl: request.apiBaseUrl,
      locale: request.locale,
    });
  };
}

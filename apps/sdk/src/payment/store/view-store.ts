// The frame's current `payment.view` (the supported methods and the masked saved cards): the shared latest-request
// helper with no key, so a reply is asked for again on `payment.stale` and retried while it is unavailable.
import { createLatestRequest, type LatestRequest } from "../../shared/frame/latest-request.js";
import type { PaymentView } from "../selection/selection-view.js";

export interface ViewStoreOptions {
  request: (signal: AbortSignal) => Promise<PaymentView>;
  locale: () => string;
  /** Called once, the first time a request fails. */
  onUnavailable: () => void;
}

export function createViewStore(options: ViewStoreOptions): LatestRequest<never, PaymentView> {
  return createLatestRequest<never, PaymentView>({
    request: (...[, , signal]) => options.request(signal),
    keyOf: () => undefined,
    isComplete: () => true,
    locale: options.locale,
    onUnavailable: options.onUnavailable,
  });
}

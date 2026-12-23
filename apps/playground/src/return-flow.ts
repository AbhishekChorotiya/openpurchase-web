import { elements, showIn } from "./dom.js";
import { fetchBackends } from "./merchant-api.js";
import { loadSdk, readStoredConnection } from "./session.js";

// Back from a redirect: the backend appends the client secret, so a session reads the final status.
const showReturnedPayment = async (clientSecret: string): Promise<void> => {
  const { returnStatus } = elements;
  // The query carries the secret; drop it before anything else.
  history.replaceState(null, "", location.pathname);
  showIn(returnStatus, "Returned from the redirect, reading the payment…");
  const connection = readStoredConnection();
  try {
    const mock = (await fetchBackends()).mock;
    const publishableKey = connection.publishableKey ?? mock?.publishableKey ?? "";
    const apiBaseUrl = connection.apiBaseUrl ?? mock?.apiBaseUrl;
    const op = await loadSdk(publishableKey, apiBaseUrl);
    const returned = await op?.retrievePayment({ clientSecret });
    showIn(returnStatus, { returned: { status: returned?.status, error: returned?.error } });
  } catch (error) {
    showIn(returnStatus, `Return failed: ${String(error)}`);
  }
};

export const handleReturnFromRedirect = (): void => {
  const returnedSecret = new URLSearchParams(location.search).get("payment_intent_client_secret");
  if (returnedSecret) void showReturnedPayment(returnedSecret);
};

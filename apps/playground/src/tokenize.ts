// The tokenize scenario: a payment-method session (v2) from the merchant server's `sdkAuthorization`, a card element,
// and `session.tokenize()`.
import type { PaymentMethodSession } from "@openpurchase/js";

import { readElementsOptions } from "./appearance.js";
import { elements, setValue, showIn, value } from "./dom.js";
import { createPaymentMethodSession } from "./merchant-api.js";
import type { BackendName } from "./merchant-api.js";
import { describeError, loadSdk } from "./session.js";

const { pmForm, pmStatus, pmCreate, pmDestroy, pmSection, pmSplit, pmCombined } = elements;
const { pmConsent, pmTokenize, pmRefresh, pmEvents, pmResult } = elements;

let session: PaymentMethodSession | undefined;
let mounted: { destroy(): void }[] = [];
let unsubscribers: (() => void)[] = [];
// Where the created session lives; the page keeps the key and the base URL the way the payment form's inputs do.
let connection: { publishableKey: string; apiBaseUrl: string } | undefined;
const events: string[] = [];

const append = (line: string): void => {
  events.push(line);
  if (pmEvents) pmEvents.textContent = events.join("\n");
};

const teardown = (): void => {
  for (const element of mounted) element.destroy();
  mounted = [];
  for (const unsubscribe of unsubscribers) unsubscribe();
  unsubscribers = [];
  events.length = 0;
  if (pmEvents) pmEvents.textContent = "";
  showIn(pmResult, "");
  if (pmSection) pmSection.hidden = true;
};

const create = async (): Promise<void> => {
  showIn(pmStatus, "Creating the session…");
  const expiresIn = value(pmForm, "expiresIn");
  const backend: BackendName = value(pmForm, "backend") === "sandbox" ? "sandbox" : "mock";
  try {
    const created = await createPaymentMethodSession({
      backend,
      storageType: value(pmForm, "storageType"),
      customerId: value(pmForm, "customerId"),
      scenario: value(pmForm, "scenario"),
      ...(expiresIn !== "" && { expiresIn: Number(expiresIn) }),
    });
    connection = { publishableKey: created.publishableKey, apiBaseUrl: created.apiBaseUrl };
    setValue(pmForm, "sdkAuthorization", created.sdkAuthorization);
    showIn(pmStatus, { created: created.sessionId });
  } catch (error) {
    showIn(pmStatus, `Create failed: ${String(error)}`);
  }
};

// The events carry completeness, brand and an error code, never card values.
const mountCard = (next: PaymentMethodSession): void => {
  const fields = next.elements(readElementsOptions());
  const isSplit = value(pmForm, "mode") === "split";
  if (pmSplit) pmSplit.hidden = !isSplit;
  if (pmCombined) pmCombined.hidden = isSplit;
  if (isSplit) {
    const parts = [
      ["cardholderName", "#pm-split-name", fields.create("cardholderName")],
      ["cardNumber", "#pm-split-number", fields.create("cardNumber")],
      ["cardExpiry", "#pm-split-expiry", fields.create("cardExpiry")],
      ["cardCvc", "#pm-split-cvc", fields.create("cardCvc")],
    ] as const;
    for (const [type, selector, element] of parts) {
      element.on("change", (event) => {
        append(`${type} ${JSON.stringify(event)}`);
      });
      element.mount(selector);
      mounted.push(element);
    }
    return;
  }
  const element = fields.create("card");
  element.on("change", (event) => {
    append(`card ${JSON.stringify(event)}`);
  });
  element.mount("#pm-card");
  mounted.push(element);
};

const start = async (): Promise<void> => {
  teardown();
  session?.destroy();
  showIn(pmStatus, "Loading…");
  try {
    const op = await loadSdk(connection?.publishableKey ?? "", connection?.apiBaseUrl);
    const next = await op?.initPaymentMethodSession({
      sdkAuthorization: value(pmForm, "sdkAuthorization"),
    });
    session = next;
    if (next === undefined) return;
    // The snapshot and the events hold a state and an id, never a token or a card.
    unsubscribers = [
      next.subscribe(() => {
        append(`subscribe ${JSON.stringify(next.getSnapshot())}`);
      }),
      next.on("expire", () => {
        append("expire");
      }),
    ];
    mountCard(next);
    if (pmSection) pmSection.hidden = false;
    showIn(pmStatus, { id: next.id, state: next.state });
  } catch (error) {
    showIn(pmStatus, describeError(error));
  }
};

const tokenize = async (): Promise<void> => {
  if (!session) return;
  if (pmTokenize) pmTokenize.disabled = true;
  showIn(pmResult, "Tokenizing…");
  try {
    // The merchant's own consent decision: the SDK sends an acceptance only when it is passed.
    const result = await session.tokenize(
      pmConsent?.checked === true ? { consent: "accepted" } : {},
    );
    showIn(pmResult, result);
  } catch (error) {
    showIn(pmResult, describeError(error));
  } finally {
    if (pmTokenize) pmTokenize.disabled = false;
  }
};

const refresh = async (): Promise<void> => {
  if (!session) return;
  try {
    showIn(pmStatus, { refreshed: (await session.refresh()).error ?? null });
  } catch (error) {
    showIn(pmStatus, describeError(error));
  }
};

export const wireTokenize = (): void => {
  pmCreate?.addEventListener("click", () => {
    void create();
  });
  pmForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    void start();
  });
  pmTokenize?.addEventListener("click", () => {
    void tokenize();
  });
  pmRefresh?.addEventListener("click", () => {
    void refresh();
  });
  pmDestroy?.addEventListener("click", () => {
    teardown();
    session?.destroy();
    showIn(pmStatus, { state: session?.state });
  });
};

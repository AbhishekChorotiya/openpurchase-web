// Wires up the playground page: create a payment, then load the SDK and start a payment session.
import type { PaymentSession } from "@openpurchase/js";

import { SAMPLE_APPEARANCE, readElementsOptions } from "./appearance.js";
import { destroyAddress, isAddressUi, mountAddress } from "./address.js";
import { billingValues, ready, resetBilling, startBilling } from "./billing-form.js";
import { wireElementMethods } from "./element-methods.js";
import { destroyExpress, mountExpress } from "./express.js";
import { elements, input, setValue, show, showIn, value } from "./dom.js";
import { createPayment, fetchBackends, seedSavedCard } from "./merchant-api.js";
import type { BackendName, Backends } from "./merchant-api.js";
import { destroyNewCard, mountNewCard } from "./new-card.js";
import {
  collapsePaymentElement,
  destroyPaymentElement,
  isPaymentMode,
  mountPaymentElement,
  paymentConfirmParams,
} from "./payment-element.js";
import { handleReturnFromRedirect } from "./return-flow.js";
import { clearEventsLog, watchSession } from "./session-events.js";
import { clearSavedSelection, destroyCvc, renderSaved, savedConfirmParams } from "./saved-cards.js";
import { describeError, loadSdk, rememberConnection } from "./session.js";
import { wireTokenize } from "./tokenize.js";

const {
  createForm,
  sessionForm,
  destroyButton,
  paySection,
  payButton,
  cardEvents,
  confirmResult,
  sandboxNote,
  scenarioRow,
  modeSelect,
  newCardBlock,
  splitBlock,
  combinedBlock,
  savedBlock,
  paymentBlock,
  payPayment,
  paymentCollapse,
  paySaved,
  serverConfirm,
  nextActionButton,
  refreshButton,
  seedButton,
  seedStatus,
  appearanceForm,
  appearanceStatus,
  partsSampleButton,
  billingUi,
} = elements;

let session: PaymentSession | undefined;
let unsubscribeMethods: (() => void) | undefined;
let backends: Backends | undefined;

const selectedBackend = (): BackendName =>
  value(createForm, "backend") === "sandbox" ? "sandbox" : "mock";

const syncBackend = (): void => {
  const backend = selectedBackend();
  if (scenarioRow) scenarioRow.hidden = backend !== "mock";
  if (seedButton) seedButton.hidden = backend !== "sandbox";
  const target = backends?.[backend];
  if (target !== undefined) {
    setValue(sessionForm, "publishableKey", target.publishableKey);
    setValue(sessionForm, "apiBaseUrl", target.apiBaseUrl);
  }
};

const loadBackends = async (): Promise<void> => {
  const result = await fetchBackends();
  backends = result;
  const sandboxOption = input(createForm, "backend")?.querySelector<HTMLOptionElement>(
    "[value=sandbox]",
  );
  if (result.sandbox === undefined) {
    if (sandboxOption) sandboxOption.disabled = true;
    if (sandboxNote) sandboxNote.textContent = "sandbox off: fill in apps/playground/.env";
  }
  syncBackend();
};

void loadBackends();

input(createForm, "backend")?.addEventListener("change", syncBackend);

const createFromForm = async (): Promise<void> => {
  show("Creating payment…");
  const sessionExpiry = value(createForm, "sessionExpiry");
  try {
    const payment = await createPayment({
      backend: selectedBackend(),
      scenario: value(createForm, "scenario"),
      amount: Number(value(createForm, "amount")),
      currency: value(createForm, "currency").toUpperCase(),
      authenticationType: value(createForm, "authenticationType"),
      customerId: value(createForm, "customerId"),
      ...(sessionExpiry !== "" && { sessionExpiry: Number(sessionExpiry) }),
      ...(serverConfirm?.checked === true && { serverConfirm: true }),
    });
    setValue(sessionForm, "preset", "");
    setValue(sessionForm, "publishableKey", payment.publishableKey);
    setValue(sessionForm, "clientSecret", payment.clientSecret);
    setValue(sessionForm, "apiBaseUrl", payment.apiBaseUrl);
    show({ created: { ...payment, clientSecret: "(filled in below)" } });
  } catch (error) {
    show(`Create failed: ${String(error)}`);
  }
};

createForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void createFromForm();
});

input(sessionForm, "preset")?.addEventListener("change", () => {
  const preset = value(sessionForm, "preset");
  if (preset === "" || backends === undefined) return;
  // Fixed payments live on the mock backend.
  setValue(createForm, "backend", "mock");
  syncBackend();
  setValue(sessionForm, "clientSecret", preset);
});

partsSampleButton?.addEventListener("click", () => {
  const field = input(appearanceForm, "appearance");
  if (field) field.value = JSON.stringify(SAMPLE_APPEARANCE, null, 2);
});

// Before a session the options are applied when the elements are created; after, as an update.
appearanceForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const options = readElementsOptions();
  if (!options) return;
  if (!session) {
    showIn(appearanceStatus, "Saved; applied when the session starts.");
    return;
  }
  try {
    session.elements(options);
    showIn(appearanceStatus, "Applied.");
  } catch (error) {
    showIn(appearanceStatus, `Not applied: ${String(error)}`);
  }
});

const isSavedMode = (): boolean => modeSelect?.value === "saved";

const updateMode = (): void => {
  const mode = modeSelect?.value ?? "card";
  if (newCardBlock) newCardBlock.hidden = mode === "saved" || mode === "payment";
  if (paymentBlock) paymentBlock.hidden = mode !== "payment";
  if (savedBlock) savedBlock.hidden = mode !== "saved";
  if (splitBlock) splitBlock.hidden = mode !== "split";
  if (combinedBlock) combinedBlock.hidden = mode !== "card";
};

const showBillingSection = (isShown: boolean): void => {
  if (elements.billingSection) elements.billingSection.hidden = !isShown;
};

const mountPayment = (next: PaymentSession): void => {
  updateMode();
  if (isAddressUi()) mountAddress(next);
  // The payment element shows each method's fields itself, so the headless form has no place beside it.
  else if (isPaymentMode()) showBillingSection(false);
  else startBilling(next);
  if (billingUi) billingUi.disabled = true;
  if (modeSelect) modeSelect.disabled = true;
  if (isPaymentMode()) mountPaymentElement(next);
  else if (isSavedMode()) renderSaved(next);
  else mountNewCard(next);
  mountExpress(next);
  unsubscribeMethods = next.on("paymentmethodschange", () => {
    if (isSavedMode()) renderSaved(next);
    show({ paymentMethods: next.paymentMethods, savedCount: next.savedPaymentMethods.length });
  });
  if (paySection) paySection.hidden = false;
};

const teardownCard = (): void => {
  resetBilling();
  destroyAddress();
  if (billingUi) billingUi.disabled = false;
  destroyNewCard();
  destroyPaymentElement();
  destroyExpress();
  destroyCvc();
  unsubscribeMethods?.();
  unsubscribeMethods = undefined;
  clearSavedSelection();
  if (modeSelect) modeSelect.disabled = false;
  if (paySection) paySection.hidden = true;
  showIn(cardEvents, "");
  showIn(confirmResult, "");
};

// The saved card's params in saved mode; undefined confirms the mounted new card.
const confirmParams = () => (isSavedMode() ? savedConfirmParams() : paymentConfirmParams());

const pay = async (button: HTMLButtonElement | null): Promise<void> => {
  if (!session) return;
  if (button) button.disabled = true;
  showIn(confirmResult, "Confirming…");
  try {
    // The fields come from the newest schema, so wait for it (E2 may still be loading).
    await ready();
    // The address element sends its own values at confirm; the page has none to pass.
    const fields = isAddressUi() ? {} : billingValues();
    const params = confirmParams();
    const pending = session.confirm({ ...params, fields });
    // A redirect leaves the page without settling, so say so while the confirm is pending.
    showIn(confirmResult, "Redirecting…");
    const result = await pending;
    showIn(confirmResult, { status: result.status, error: result.error });
  } catch (error) {
    showIn(confirmResult, describeError(error));
  } finally {
    if (button) button.disabled = false;
  }
};

payButton?.addEventListener("click", () => {
  void pay(payButton);
});

payPayment?.addEventListener("click", () => {
  void pay(payPayment);
});

paymentCollapse?.addEventListener("click", collapsePaymentElement);

paySaved?.addEventListener("click", () => {
  void pay(paySaved);
});

modeSelect?.addEventListener("change", updateMode);

// The payment was confirmed by the merchant's server: continue it (3DS, redirect) in the browser.
const continuePayment = async (): Promise<void> => {
  if (!session) return;
  showIn(confirmResult, "Continuing…");
  try {
    const result = await session.handleNextAction();
    showIn(confirmResult, { status: result.status, error: result.error });
  } catch (error) {
    showIn(confirmResult, describeError(error));
  }
};

nextActionButton?.addEventListener("click", () => {
  void continuePayment();
});

const refreshSession = async (): Promise<void> => {
  const current = session;
  if (!current) return;
  try {
    const result = await current.refresh();
    show({ refreshed: { error: result.error, savedCount: current.savedPaymentMethods.length } });
  } catch (error) {
    show(String(error));
  }
};

refreshButton?.addEventListener("click", () => {
  void refreshSession();
});

const seedCard = async (): Promise<void> => {
  if (seedStatus) seedStatus.textContent = "Seeding…";
  try {
    const result = await seedSavedCard();
    if (seedStatus) {
      seedStatus.textContent = result.seeded
        ? "Seeded a saved card. Create a new payment, then start a session."
        : "A saved card already exists.";
    }
  } catch (error) {
    if (seedStatus) seedStatus.textContent = `Seed failed: ${String(error)}`;
  }
};

seedButton?.addEventListener("click", () => {
  void seedCard();
});

const startSession = async (): Promise<void> => {
  const apiBaseUrl = value(sessionForm, "apiBaseUrl");
  show("Loading…");
  teardownCard();
  session?.destroy();
  clearEventsLog();

  rememberConnection();
  try {
    const op = await loadSdk(
      value(sessionForm, "publishableKey"),
      apiBaseUrl,
      value(appearanceForm, "locale"),
    );
    const next = await op?.initPaymentSession({
      clientSecret: value(sessionForm, "clientSecret"),
    });
    session = next;
    if (next) {
      watchSession(next);
      mountPayment(next);
    }
    show({
      id: next?.id,
      state: next?.state,
      payment: next?.payment,
      paymentMethods: next?.paymentMethods,
      savedCount: next?.savedPaymentMethods.length,
    });
  } catch (error) {
    show(describeError(error));
  }
};

sessionForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void startSession();
});

destroyButton?.addEventListener("click", () => {
  teardownCard();
  session?.destroy();
  show({ state: session?.state });
});

wireElementMethods();
wireTokenize();
handleReturnFromRedirect();

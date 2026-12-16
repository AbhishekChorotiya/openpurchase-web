import type { PaymentSession } from "@openpurchase/js";

import { elements } from "./dom.js";

const MAX_LINES = 100;
const lines: string[] = [];
let unsubscribers: (() => void)[] = [];

const append = (line: string): void => {
  lines.push(line);
  if (lines.length > MAX_LINES) lines.shift();
  if (elements.sessionEvents) elements.sessionEvents.textContent = lines.join("\n");
};

// The events carry statuses and counts, never card values or the client secret.
export const watchSession = (session: PaymentSession): void => {
  stopWatching();
  const state = (): void => {
    if (elements.sessionState) elements.sessionState.textContent = session.getSnapshot().state;
  };
  state();
  unsubscribers = [
    session.subscribe(() => {
      state();
      append(`subscribe ${JSON.stringify({ state: session.getSnapshot().state })}`);
    }),
    session.on("statuschange", (change) => {
      append(`statuschange ${JSON.stringify(change)}`);
    }),
    session.on("expire", () => {
      append("expire");
    }),
    session.on("paymentmethodschange", () => {
      append("paymentmethodschange");
    }),
    session.on("confirmresult", (result) => {
      append(`confirmresult ${JSON.stringify(result)}`);
    }),
    session.on("error", (event) => {
      append(`error ${JSON.stringify(event)}`);
    }),
  ];
};

const stopWatching = (): void => {
  for (const unsubscribe of unsubscribers) unsubscribe();
  unsubscribers = [];
};

export const clearEventsLog = (): void => {
  lines.length = 0;
  if (elements.sessionEvents) elements.sessionEvents.textContent = "";
  if (elements.sessionState) elements.sessionState.textContent = "";
};

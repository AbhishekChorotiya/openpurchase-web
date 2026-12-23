import { IntegrationError, isOpError, loadOpenPurchase } from "@openpurchase/js";
import * as z from "zod/mini";

import { elements, value } from "./dom.js";

const CONNECTION_STORAGE_KEY = "playground.connection";

const storedConnectionSchema = z.object({
  publishableKey: z.optional(z.string()),
  apiBaseUrl: z.optional(z.string()),
});
type StoredConnection = z.output<typeof storedConnectionSchema>;

// The locale also localizes the labels of fetchFormSchema(), which are fixed when the session starts.
export const loadSdk = (publishableKey: string, apiBaseUrl?: string, locale?: string) =>
  loadOpenPurchase(publishableKey, {
    script: {
      origin: import.meta.env.VITE_OP_SDK_ORIGIN,
      version: import.meta.env.VITE_OP_SDK_VERSION,
    },
    ...(apiBaseUrl && { apiBaseUrl }),
    ...(locale && { locale }),
  });

// A printable form of an error: a string, or the structured OpError.
export const describeError = (error: unknown): string | { opError: unknown } => {
  if (error instanceof IntegrationError) return `IntegrationError ${error.code}: ${error.message}`;
  if (isOpError(error)) return { opError: error };
  return String(error);
};

export const rememberConnection = (): void => {
  try {
    sessionStorage.setItem(
      CONNECTION_STORAGE_KEY,
      JSON.stringify({
        publishableKey: value(elements.sessionForm, "publishableKey"),
        apiBaseUrl: value(elements.sessionForm, "apiBaseUrl"),
      }),
    );
  } catch {
    // Storage blocked: the return flow falls back to the mock backend.
  }
};

export const readStoredConnection = (): StoredConnection => {
  try {
    return storedConnectionSchema.parse(
      JSON.parse(sessionStorage.getItem(CONNECTION_STORAGE_KEY) ?? "{}"),
    );
  } catch {
    // No stored connection: use the mock backend.
    return {};
  }
};

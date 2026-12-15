// The part of Google's `google.payments.api` the host calls. Google ships no types, so this is the surface read here and nothing more.
import type { SheetRequest } from "../../shared/protocol/messages/controller-wallet.js";

export interface ButtonOptions {
  readonly onClick: () => void;
  // Where Google puts the `<style>` tags of its button: the shadow root, not the merchant's document.
  readonly buttonRootNode: ShadowRoot;
  readonly buttonSizeMode: "fill";
  readonly allowedPaymentMethods: readonly unknown[];
  readonly buttonLocale: string;
  readonly buttonType?: string;
  readonly buttonColor?: string;
}

export interface PaymentsClient {
  isReadyToPay(request: object): Promise<{ readonly result: boolean }>;
  createButton(options: ButtonOptions): HTMLElement;
  loadPaymentData(request: SheetRequest): Promise<unknown>;
}

export interface PaymentsClientOptions {
  readonly environment: "TEST" | "PRODUCTION";
  // Google puts it on the styles it injects; without it a strict `style-src` leaves the button unstyled and dead.
  readonly nonce?: string;
  // No `onPaymentDataChanged`: shipping is fixed, so Google never asks for a repricing.
  readonly paymentDataCallbacks: {
    readonly onPaymentAuthorized: (data: unknown) => Promise<unknown>;
  };
}

export interface GooglePaymentsApi {
  readonly PaymentsClient: new (options: PaymentsClientOptions) => PaymentsClient;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function isGooglePaymentsApi(value: unknown): value is GooglePaymentsApi {
  return isRecord(value) && typeof value["PaymentsClient"] === "function";
}

/** `google.payments.api` of the window, or undefined while pay.js has not run. */
export function readGoogleApi(win: Window): GooglePaymentsApi | undefined {
  const google: unknown = Reflect.get(win, "google");
  const payments = isRecord(google) ? google["payments"] : undefined;
  const api = isRecord(payments) ? payments["api"] : undefined;
  return isGooglePaymentsApi(api) ? api : undefined;
}

/** Whether the event is a CSP violation of a `style-src` directive. */
export function isStyleViolation(event: Event): boolean {
  const directive: unknown = Reflect.get(event, "effectiveDirective");
  return typeof directive === "string" && directive.startsWith("style-src");
}

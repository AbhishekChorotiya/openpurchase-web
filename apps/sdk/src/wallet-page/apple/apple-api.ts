// The part of Safari's `ApplePaySession` the page calls. Safari ships it natively, with no script to load; this is the surface read
// here and nothing more.
import {
  appleAuthorizationSchema,
  type AppleSheetRequest,
} from "../../shared/protocol/messages/apple-wallet.js";

interface ApplePaySessionApi {
  onvalidatemerchant: (() => void) | null;
  onpaymentauthorized: ((event: { readonly payment: unknown }) => void) | null;
  oncancel: (() => void) | null;
  begin(): void;
  abort(): void;
  completeMerchantValidation(merchantSession: object): void;
  completePayment(result: { readonly status: number; readonly errors?: readonly unknown[] }): void;
}

export interface ApplePayApi {
  new (version: number, request: AppleSheetRequest): ApplePaySessionApi;
  canMakePayments(): boolean;
  supportsVersion(version: number): boolean;
  readonly STATUS_SUCCESS: number;
  readonly STATUS_FAILURE: number;
}

// Newest first. Every field of the controller's request exists from version 3 on, so any version the browser supports will do.
const APPLE_VERSIONS = [14, 12, 10, 6, 3];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function isApplePayApi(value: unknown): value is ApplePayApi {
  return (
    typeof value === "function" &&
    typeof Reflect.get(value, "canMakePayments") === "function" &&
    typeof Reflect.get(value, "supportsVersion") === "function"
  );
}

/** `ApplePaySession` of the window, or undefined where the browser has none. */
export function readApplePay(win: Window): ApplePayApi | undefined {
  const api: unknown = Reflect.get(win, "ApplePaySession");
  return isApplePayApi(api) ? api : undefined;
}

type ApplePayErrorClass = new (code: string, field: undefined, message: string) => unknown;
const isErrorClass = (value: unknown): value is ApplePayErrorClass => typeof value === "function";

/** Whether this device can pay with Apple Pay at all. Safari answers it without a registered domain. */
export function canMakePayments(api: ApplePayApi): boolean {
  try {
    return api.canMakePayments();
  } catch {
    return false;
  }
}

/** The newest session version this Safari supports. */
export function pickVersion(api: ApplePayApi): number | undefined {
  try {
    return APPLE_VERSIONS.find((version) => api.supportsVersion(version));
  } catch {
    return undefined;
  }
}

/** An `ApplePayError` of the unknown kind with the controller's text, where Safari has the class; the sheet then shows the text. */
export function toApplePayError(win: Window, message: string): unknown {
  const errorClass: unknown = Reflect.get(win, "ApplePayError");
  return isErrorClass(errorClass) ? new errorClass("unknown", undefined, message) : undefined;
}

/**
 * SECURITY: the token and contacts of an `ApplePayPayment` as the controller reads them. `paymentData` leaves as the JSON text
 * Safari gave, so the backend sees the exact bytes; the schema keeps only the fields the controller reads and bounds each one.
 */
export function readAuthorization(payment: unknown) {
  const token = isRecord(payment) ? payment["token"] : undefined;
  const billing = isRecord(payment) ? payment["billingContact"] : undefined;
  const shipping = isRecord(payment) ? payment["shippingContact"] : undefined;
  return appleAuthorizationSchema.safeParse({
    paymentData: isRecord(token) ? JSON.stringify(token["paymentData"]) : undefined,
    paymentMethod: isRecord(token) ? token["paymentMethod"] : undefined,
    transactionIdentifier: isRecord(token) ? token["transactionIdentifier"] : undefined,
    ...(billing !== undefined && { billingContact: billing }),
    ...(shipping !== undefined && { shippingContact: shipping }),
  });
}

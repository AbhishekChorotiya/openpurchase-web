// The part of PayPal's JS SDK v6 (`window.paypal`) the page calls. PayPal ships its own types only through npm, and the page loads
// the script, so this is the surface read here and nothing more. The script URL is the one place the SDK version is named.
import { isRecord } from "../runtime/is-record.js";

// One exact version, from a reviewed bump (ADR-052); the URL path is what the page's header allows (`/web-sdk/` on this build's host).
const SDK_VERSION = "6.74.0";
const HOSTS = { production: "https://www.paypal.com", test: "https://www.sandbox.paypal.com" };

/** The core script of one build environment. */
export const paypalSdkUrl = (environment: "production" | "test"): string =>
  `${HOSTS[environment]}/web-sdk/v${SDK_VERSION}/core`;
// SECURITY: the host comes from the build, never from a message: a wallet origin built for sandbox cannot be told to load the live script.
export const PAYPAL_SDK_URL = paypalSdkUrl(__OP_WALLET_ENVIRONMENT__);
export const PAYPAL_ENVIRONMENT =
  __OP_WALLET_ENVIRONMENT__ === "production" ? "PRODUCTION" : "TEST";

export interface PaypalCallbacks {
  readonly onApprove: (data: unknown) => void;
  readonly onCancel: () => void;
  readonly onError: (error: unknown) => void;
}

export interface PaypalSession {
  /** Opens the popup at once (mode `auto`) and shows PayPal's loading page until `order` settles; called inside the click handler. */
  start(
    options: { readonly presentationMode: "auto" },
    order: Promise<{ readonly orderId: string }>,
  ): Promise<unknown>;
}

export interface PaypalInstance {
  findEligibleMethods(options: {
    readonly currencyCode: string;
  }): Promise<{ isEligible(method: string): boolean }>;
  createPayPalOneTimePaymentSession(callbacks: PaypalCallbacks): PaypalSession;
}

export interface PaypalApi {
  isBrowserSupportedByPayPal(): boolean;
  createInstance(options: {
    readonly clientId: string;
    readonly components: readonly string[];
  }): Promise<PaypalInstance>;
}

function isPaypalApi(value: unknown): value is PaypalApi {
  return (
    isRecord(value) &&
    typeof value["createInstance"] === "function" &&
    typeof value["isBrowserSupportedByPayPal"] === "function"
  );
}

/** `window.paypal`, or undefined while the SDK has not run. */
export function readPaypalApi(pageWindow: Window): PaypalApi | undefined {
  const api: unknown = Reflect.get(pageWindow, "paypal");
  return isPaypalApi(api) ? api : undefined;
}

/** Whether the event is a Trusted Types violation: PayPal's script made a policy the header does not name, or wrote to a sink. */
export function isPolicyViolation(event: Event): boolean {
  const directive: unknown = Reflect.get(event, "effectiveDirective");
  return directive === "trusted-types" || directive === "require-trusted-types-for";
}

/** The `<paypal-button type>` for the merchant's button type; PayPal's own look when the merchant asks for `plain`. */
export const BUTTON_TYPES = {
  plain: undefined,
  buy: "buy",
  pay: "pay",
  checkout: "checkout",
} as const;

// What PayPal's SDK says when the customer closes the popup. It is text, not a code, so the manual canary (`apps/e2e/scripts/paypal-canary.js`)
// reads this constant and fails when the real script no longer contains it.
const WINDOW_CLOSED_MESSAGE = "Window is closed";

/** Whether PayPal reports the customer closed its window: the old SDK counted that as a cancel, not an error. The text is read, never kept. */
export function isWindowClosed(error: unknown): boolean {
  return error instanceof Error && error.message.includes(WINDOW_CLOSED_MESSAGE);
}

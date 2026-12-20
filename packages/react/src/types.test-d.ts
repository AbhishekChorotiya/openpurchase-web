// Type tests: each props type forwards the exact core type it wraps (vitest `typecheck`).
import type {
  AddressElement,
  AddressElementChangeEvent,
  AddressElementOptions,
  CardCvcOptions,
  CardElement,
  CardElementChangeEvent,
  CardElementOptions,
  CardFieldChangeEvent,
  CardFieldElement,
  CardFieldOptions,
  CardNumberElement,
  CardNumberOptions,
  ExpressCheckoutApproveEvent,
  ExpressCheckoutCancelEvent,
  ExpressCheckoutClickEvent,
  ExpressCheckoutElement as ExpressCheckoutHandle,
  ExpressCheckoutElementOptions,
  ExpressCheckoutReadyEvent,
  PaymentElement as PaymentElementHandle,
  PaymentElementChangeEvent,
  PaymentElementOptions,
  PaymentSessionSnapshot,
  ElementsOptions,
  OpenPurchase,
  PaymentSession,
  PaymentMethodsChange,
  SessionState,
} from "@openpurchase/js";
import type { CSSProperties, Ref } from "react";
import { expectTypeOf, test } from "vitest";

import type { AddressElementProps } from "./address-element.js";
import type { CardProps } from "./card.js";
import type { CardCvcProps } from "./card-cvc.js";
import type { CardExpiryProps } from "./card-expiry.js";
import type { CardholderNameProps } from "./cardholder-name.js";
import type { CardNumberProps } from "./card-number.js";
import type { ExpressCheckoutElementProps } from "./express-checkout-element.js";
import type { PaymentElementProps } from "./payment-element.js";
import type { OpState } from "./op-context.js";
import type { OpProviderProps } from "./op-provider.js";
import type { PaymentSessionStatus } from "./payment-session-context.js";
import type { PaymentSessionProviderProps } from "./payment-session-provider.js";
import { useOpenPurchase } from "./use-open-purchase.js";
import { usePaymentMethods } from "./use-payment-methods.js";
import { usePaymentSession } from "./use-payment-session.js";

test("element props forward core's option, event and handle types", () => {
  expectTypeOf<CardProps["options"]>().toEqualTypeOf<CardElementOptions | undefined>();
  expectTypeOf<CardProps["ref"]>().toEqualTypeOf<Ref<CardElement> | undefined>();
  expectTypeOf<
    Parameters<NonNullable<CardProps["onChange"]>>[0]
  >().toEqualTypeOf<CardElementChangeEvent>();
  expectTypeOf<CardNumberProps["options"]>().toEqualTypeOf<CardNumberOptions | undefined>();
  expectTypeOf<CardNumberProps["ref"]>().toEqualTypeOf<Ref<CardNumberElement> | undefined>();
  expectTypeOf<NonNullable<CardProps["options"]>>().toHaveProperty("showBrandIcon");
  expectTypeOf<CardExpiryProps["options"]>().toEqualTypeOf<CardFieldOptions | undefined>();
  expectTypeOf<CardExpiryProps["ref"]>().toEqualTypeOf<Ref<CardFieldElement> | undefined>();
  expectTypeOf<CardholderNameProps["options"]>().toEqualTypeOf<CardFieldOptions | undefined>();
  expectTypeOf<CardholderNameProps["ref"]>().toEqualTypeOf<Ref<CardFieldElement> | undefined>();
  expectTypeOf<CardCvcProps["options"]>().toEqualTypeOf<CardCvcOptions | undefined>();
  expectTypeOf<
    Parameters<NonNullable<CardCvcProps["onChange"]>>[0]
  >().toEqualTypeOf<CardFieldChangeEvent>();
  expectTypeOf<CardProps["style"]>().toEqualTypeOf<CSSProperties | undefined>();
  expectTypeOf<CardProps["fallbackHeight"]>().toEqualTypeOf<number | undefined>();
});

test("address element props forward core's option, event and handle types", () => {
  expectTypeOf<AddressElementProps["options"]>().toEqualTypeOf<AddressElementOptions>();
  expectTypeOf<AddressElementProps["ref"]>().toEqualTypeOf<Ref<AddressElement> | undefined>();
  expectTypeOf<
    Parameters<NonNullable<AddressElementProps["onChange"]>>[0]
  >().toEqualTypeOf<AddressElementChangeEvent>();
  expectTypeOf<AddressElementProps["fallbackHeight"]>().toEqualTypeOf<number | undefined>();
});

test("payment element props forward core's option, event and handle types", () => {
  expectTypeOf<PaymentElementProps["options"]>().toEqualTypeOf<PaymentElementOptions | undefined>();
  expectTypeOf<PaymentElementProps["ref"]>().toEqualTypeOf<Ref<PaymentElementHandle> | undefined>();
  expectTypeOf<
    Parameters<NonNullable<PaymentElementProps["onChange"]>>[0]
  >().toEqualTypeOf<PaymentElementChangeEvent>();
  expectTypeOf<PaymentElementProps["fallbackHeight"]>().toEqualTypeOf<number | undefined>();
  expectTypeOf<NonNullable<PaymentElementProps["options"]>>().toHaveProperty("readOnly");
  expectTypeOf<NonNullable<PaymentElementProps["options"]>>().not.toHaveProperty("disabled");
});

test("the payment change event carries no values, brand or last four digits", () => {
  expectTypeOf<keyof PaymentElementChangeEvent>().toEqualTypeOf<
    "complete" | "empty" | "selected" | "saveRequested" | "error"
  >();
  expectTypeOf<keyof NonNullable<PaymentElementChangeEvent["selected"]>>().toEqualTypeOf<
    "type" | "savedPaymentMethodId"
  >();
});

test("the payment handle has focus, blur, clear and collapse", () => {
  expectTypeOf<PaymentElementHandle["focus"]>().toEqualTypeOf<() => void>();
  expectTypeOf<PaymentElementHandle["blur"]>().toEqualTypeOf<() => void>();
  expectTypeOf<PaymentElementHandle["clear"]>().toEqualTypeOf<() => void>();
  expectTypeOf<PaymentElementHandle["collapse"]>().toEqualTypeOf<() => void>();
});

test("provider props", () => {
  expectTypeOf<OpProviderProps["op"]>().toEqualTypeOf<
    OpenPurchase | null | Promise<OpenPurchase | null>
  >();
  expectTypeOf<PaymentSessionProviderProps["options"]>().toEqualTypeOf<
    { readonly clientSecret: string } | { readonly sdkAuthorization: string }
  >();
  expectTypeOf<PaymentSessionProviderProps["elementsOptions"]>().toEqualTypeOf<
    ElementsOptions | undefined
  >();
});

test("states and hooks", () => {
  expectTypeOf<OpState>().toEqualTypeOf<"loading" | "ready" | "unavailable" | "error">();
  expectTypeOf<PaymentSessionStatus>().toEqualTypeOf<"loading" | "error" | SessionState>();
  expectTypeOf(usePaymentSession)
    .returns.toHaveProperty("session")
    .toEqualTypeOf<PaymentSession | null>();
  expectTypeOf(usePaymentSession)
    .returns.toHaveProperty("snapshot")
    .toEqualTypeOf<PaymentSessionSnapshot | null>();
  expectTypeOf(useOpenPurchase).returns.toHaveProperty("state").toEqualTypeOf<OpState>();
  expectTypeOf(usePaymentMethods().paymentMethods).toEqualTypeOf<
    PaymentMethodsChange["paymentMethods"]
  >();
});

test("ExpressCheckoutElementProps forwards the exact core types", () => {
  expectTypeOf<ExpressCheckoutElementProps["options"]>().toEqualTypeOf<
    ExpressCheckoutElementOptions | undefined
  >();
  expectTypeOf<ExpressCheckoutElementProps["ref"]>().toEqualTypeOf<
    Ref<ExpressCheckoutHandle> | undefined
  >();
  expectTypeOf<
    Parameters<NonNullable<ExpressCheckoutElementProps["onReady"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutReadyEvent>();
  expectTypeOf<
    Parameters<NonNullable<ExpressCheckoutElementProps["onClick"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutClickEvent>();
  expectTypeOf<
    Parameters<NonNullable<ExpressCheckoutElementProps["onCancel"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutCancelEvent>();
  expectTypeOf<
    Parameters<NonNullable<ExpressCheckoutElementProps["onApprove"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutApproveEvent>();
  expectTypeOf<ExpressCheckoutElementProps["fallbackHeight"]>().toEqualTypeOf<number | undefined>();
});

test("PaymentElementProps carries the four wallet event props with core's event types", () => {
  expectTypeOf<
    Parameters<NonNullable<PaymentElementProps["onWalletsReady"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutReadyEvent>();
  expectTypeOf<
    Parameters<NonNullable<PaymentElementProps["onWalletClick"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutClickEvent>();
  expectTypeOf<
    Parameters<NonNullable<PaymentElementProps["onWalletCancel"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutCancelEvent>();
  expectTypeOf<
    Parameters<NonNullable<PaymentElementProps["onWalletApprove"]>>[0]
  >().toEqualTypeOf<ExpressCheckoutApproveEvent>();
});

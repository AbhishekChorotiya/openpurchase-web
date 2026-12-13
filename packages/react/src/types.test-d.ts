// Type tests: each props type forwards the exact core type it wraps (vitest `typecheck`).
import type {
  CardCvcOptions,
  CardElement,
  CardElementChangeEvent,
  CardElementOptions,
  CardFieldChangeEvent,
  CardFieldElement,
  CardFieldOptions,
  CardNumberElement,
  CardNumberOptions,
  PaymentSessionSnapshot,
  ElementsOptions,
  OpenPurchase,
  PaymentSession,
  PaymentMethodsChange,
  SessionState,
} from "@openpurchase/js";
import type { CSSProperties, Ref } from "react";
import { expectTypeOf, test } from "vitest";

import type {
  CardCvcProps,
  CardExpiryProps,
  CardholderNameProps,
  CardNumberProps,
  CardProps,
  OpProviderProps,
  OpState,
  PaymentSessionProviderProps,
  PaymentSessionStatus,
} from "./index.js";
import { usePaymentMethods, usePaymentSession, useOpenPurchase } from "./index.js";

test("element props forward core's option, event and handle types", () => {
  expectTypeOf<CardProps["options"]>().toEqualTypeOf<CardElementOptions | undefined>();
  expectTypeOf<CardProps["ref"]>().toEqualTypeOf<Ref<CardElement> | undefined>();
  expectTypeOf<
    Parameters<NonNullable<CardProps["onChange"]>>[0]
  >().toEqualTypeOf<CardElementChangeEvent>();
  expectTypeOf<CardNumberProps["options"]>().toEqualTypeOf<CardNumberOptions | undefined>();
  expectTypeOf<CardNumberProps["ref"]>().toEqualTypeOf<Ref<CardNumberElement> | undefined>();
  expectTypeOf<NonNullable<CardProps["options"]>>().toHaveProperty("showBrandIcon");
  for (const props of [
    null as unknown as CardExpiryProps,
    null as unknown as CardholderNameProps,
  ]) {
    expectTypeOf(props.options).toEqualTypeOf<CardFieldOptions | undefined>();
    expectTypeOf(props.ref).toEqualTypeOf<Ref<CardFieldElement> | undefined>();
  }
  expectTypeOf<CardCvcProps["options"]>().toEqualTypeOf<CardCvcOptions | undefined>();
  expectTypeOf<
    Parameters<NonNullable<CardCvcProps["onChange"]>>[0]
  >().toEqualTypeOf<CardFieldChangeEvent>();
  expectTypeOf<CardProps["style"]>().toEqualTypeOf<CSSProperties | undefined>();
  expectTypeOf<CardProps["fallbackHeight"]>().toEqualTypeOf<number | undefined>();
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

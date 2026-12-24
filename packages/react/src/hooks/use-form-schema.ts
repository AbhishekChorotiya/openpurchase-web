"use client";

import type { FormSchema, PaymentMethodType, PaymentSession } from "@openpurchase/js";
import { useContext, useEffect, useState } from "react";

import { OpContext } from "../providers/op-context.js";
import { PaymentSessionContext } from "../providers/payment-session-context.js";
import { usePaymentMethods } from "./use-payment-methods.js";

/**
 * Options of {@link useFormSchema}.
 * @since 0.1.0
 */
export interface UseFormSchemaOptions {
  /** The country the merchant's form holds (the value of `schema.dependsOnCountry`). */
  readonly billingCountry?: string;
  /** The saved payment method the customer picked. */
  readonly savedPaymentMethodId?: string;
}

interface Loaded {
  readonly session: PaymentSession;
  readonly type: PaymentMethodType;
  readonly billingCountry: string | undefined;
  readonly savedPaymentMethodId: string | undefined;
  readonly methodTypes: string;
  readonly revision: number;
  readonly schema: FormSchema | null;
  readonly error: unknown;
}

/**
 * The fields to render for a payment method, from `session.fetchFormSchema()`; the first render is
 * `{ schema: null, isPending: true }`. A country or saved-card change keeps the schema while the next
 * loads; a `type` or session change never shows the previous one. While `schema.complete` is `false`
 * it asks again after every `paymentmethodschange`.
 * @throws Error when called outside a `PaymentSessionProvider`
 * @since 0.1.0
 */
export function useFormSchema(
  type: PaymentMethodType,
  options?: UseFormSchemaOptions,
): {
  readonly schema: FormSchema | null;
  readonly isPending: boolean;
  readonly error: unknown;
} {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("useFormSchema must be used inside <PaymentSessionProvider>.");
  const isOpUnavailable = useContext(OpContext)?.state === "unavailable";
  const session = context.session;
  const billingCountry = options?.billingCountry;
  const savedPaymentMethodId = options?.savedPaymentMethodId;
  // The list's content, not its identity: a `busy` flip re-creates the lists.
  const methodTypes = usePaymentMethods()
    .paymentMethods.map((method) => method.type)
    .join("\n");
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const isIncomplete = loaded?.schema?.complete === false;

  useEffect(() => {
    if (!session || !isIncomplete) return;
    return session.on("paymentmethodschange", () => {
      setRevision((count) => count + 1);
    });
  }, [session, isIncomplete]);

  useEffect(() => {
    if (!session) return;
    let isCurrent = true;
    const request = { session, type, billingCountry, savedPaymentMethodId, methodTypes, revision };
    const callOptions = {
      ...(billingCountry !== undefined && { billingCountry }),
      ...(savedPaymentMethodId !== undefined && { savedPaymentMethodId }),
    };
    session.fetchFormSchema(type, callOptions).then(
      (schema) => {
        if (isCurrent) setLoaded({ ...request, schema, error: undefined });
      },
      (error: unknown) => {
        if (isCurrent) {
          setLoaded((previous) => ({
            ...request,
            schema:
              previous?.session === session && previous.type === type ? previous.schema : null,
            error,
          }));
        }
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [session, type, billingCountry, savedPaymentMethodId, methodTypes, revision]);

  if (!session) {
    return {
      schema: null,
      isPending: !isOpUnavailable && context.state !== "error",
      error: context.state === "error" ? context.error : undefined,
    };
  }
  const isSettled =
    loaded?.session === session &&
    loaded.type === type &&
    loaded.billingCountry === billingCountry &&
    loaded.savedPaymentMethodId === savedPaymentMethodId &&
    loaded.methodTypes === methodTypes &&
    loaded.revision === revision;
  const isSameForm = loaded?.session === session && loaded.type === type;
  return {
    schema: isSameForm ? loaded.schema : null,
    isPending: !isSettled,
    error: isSettled ? loaded.error : undefined,
  };
}

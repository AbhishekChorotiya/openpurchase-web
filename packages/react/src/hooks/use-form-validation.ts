"use client";

import type { FormErrors, FormValues, PaymentMethodType, PaymentSession } from "@openpurchase/js";
import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { PaymentSessionContext } from "../providers/payment-session-context.js";

const NO_ERRORS: FormErrors = Object.freeze({});

interface Scope {
  readonly session: PaymentSession | null;
  readonly type: PaymentMethodType;
  readonly savedPaymentMethodId: string | undefined;
}

interface State extends Scope {
  readonly errors: FormErrors;
  readonly isValidating: boolean;
}

function isSameScope(a: Scope | null, b: Scope): boolean {
  return (
    a !== null &&
    a.session === b.session &&
    a.type === b.type &&
    a.savedPaymentMethodId === b.savedPaymentMethodId
  );
}

/**
 * Validates a payment method's form with `session.validateForm()` when you call `validate(values)`.
 * `errors` is the latest call's result (ids, codes, messages; never a value). A stale call, or one for
 * another form, resolves its own promise and leaves `errors` alone.
 * @throws Error when called outside a `PaymentSessionProvider`
 * @since 0.1.0
 */
export function useFormValidation(
  type: PaymentMethodType,
  options?: { readonly savedPaymentMethodId?: string },
): {
  readonly errors: FormErrors;
  readonly isValidating: boolean;
  readonly validate: (values: FormValues) => Promise<FormErrors>;
  readonly reset: () => void;
} {
  const context = useContext(PaymentSessionContext);
  if (!context) throw new Error("useFormValidation must be used inside <PaymentSessionProvider>.");
  const session = context.session;
  const savedPaymentMethodId = options?.savedPaymentMethodId;
  const scope: Scope = { session, type, savedPaymentMethodId };
  const [state, setState] = useState<State | null>(null);
  // The form shown (null once unmounted) and the newest call.
  const currentRef = useRef<Scope | null>(null);
  const latestCallRef = useRef(0);

  useEffect(() => {
    currentRef.current = { session, type, savedPaymentMethodId };
    return () => {
      currentRef.current = null;
    };
  }, [session, type, savedPaymentMethodId]);

  const validate = useCallback(
    async (values: FormValues): Promise<FormErrors> => {
      if (!session) throw new Error("validate() was called before the session was ready");
      const call = ++latestCallRef.current;
      const callScope: Scope = { session, type, savedPaymentMethodId };
      const settle = (errors?: FormErrors): void => {
        if (latestCallRef.current !== call) return;
        const isShown = isSameScope(currentRef.current, callScope);
        setState(
          (previous) =>
            previous && {
              ...previous,
              errors: errors && isShown ? errors : previous.errors,
              isValidating: false,
            },
        );
      };
      setState((previous) => ({
        ...callScope,
        errors: previous && isSameScope(previous, callScope) ? previous.errors : NO_ERRORS,
        isValidating: true,
      }));
      try {
        const errors = await session.validateForm(
          type,
          values,
          savedPaymentMethodId === undefined ? undefined : { savedPaymentMethodId },
        );
        settle(errors);
        return errors;
      } catch (error) {
        settle();
        throw error;
      }
    },
    [session, type, savedPaymentMethodId],
  );

  const reset = useCallback((): void => {
    latestCallRef.current += 1;
    setState(null);
  }, []);

  const isShown = state !== null && isSameScope(state, scope);
  return {
    errors: isShown ? state.errors : NO_ERRORS,
    isValidating: isShown && state.isValidating,
    validate,
    reset,
  };
}

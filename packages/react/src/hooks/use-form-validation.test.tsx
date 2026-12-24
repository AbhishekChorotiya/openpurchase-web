// @vitest-environment jsdom
import type { FormErrors, PaymentMethodType } from "@openpurchase/js";
import { IntegrationError } from "@openpurchase/js";
import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { OpProvider } from "../providers/op-provider.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";
import { useFormValidation } from "./use-form-validation.js";

type Result = ReturnType<typeof useFormValidation>;

const SENTINEL = "sentinel-value-4f9c1d";

interface Props {
  readonly secret?: string;
  readonly savedId?: string | undefined;
  readonly type?: PaymentMethodType | undefined;
}

function setup(fake = createFakeOp(), initial: Props = {}) {
  const results: Result[] = [];
  function Probe(props: Props): null {
    results.push(
      useFormValidation(
        props.type ?? "card",
        props.savedId === undefined ? undefined : { savedPaymentMethodId: props.savedId },
      ),
    );
    return null;
  }
  function Tree(props: Props) {
    return (
      <StrictMode>
        <OpProvider op={fake.op}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: props.secret ?? "secret_a" }}>
            <Probe savedId={props.savedId} type={props.type} />
          </PaymentSessionProvider>
        </OpProvider>
      </StrictMode>
    );
  }
  const view = render(<Tree {...initial} />);
  return {
    fake,
    last: (): Result => {
      const latest = results.at(-1);
      if (!latest) throw new Error("nothing rendered");
      return latest;
    },
    all: results,
    rerender: (next: Props) => {
      view.rerender(<Tree {...next} />);
    },
    unmount: view.unmount,
  };
}

function deferred() {
  const hold: { resolve?: (errors: FormErrors) => void; reject?: (error: Error) => void } = {};
  const promise = new Promise<FormErrors>((resolve, reject) => {
    hold.resolve = resolve;
    hold.reject = reject;
  });
  return {
    promise,
    resolve: (errors: FormErrors) => hold.resolve?.(errors),
    reject: (error: Error) => hold.reject?.(error),
  };
}

const REQUIRED: FormErrors = { email: { code: "field_required", message: "Required." } };

describe("useFormValidation", () => {
  it("returns and keeps the errors of the latest validate()", async () => {
    const view = setup();
    await flush();
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
    let returned: FormErrors = {};
    await act(async () => {
      returned = await view.last().validate({});
    });
    expect(returned).toMatchObject({ email: { code: "field_required" } });
    expect(view.last().errors).toEqual(returned);
    expect(view.last().isValidating).toBe(false);
    await act(async () => {
      await view.last().validate({ email: "a@b.c", "billing.address.country": "US" });
    });
    expect(view.last().errors).toEqual({});
  });

  it("passes the saved payment method id to the session", async () => {
    const view = setup(createFakeOp(), { savedId: "pm_1" });
    await flush();
    await act(async () => {
      await view.last().validate({});
    });
    expect(view.fake.sessions[0]?.validateForm).toHaveBeenCalledWith(
      "card",
      {},
      {
        savedPaymentMethodId: "pm_1",
      },
    );
  });

  it("lets the newest call win when two overlap", async () => {
    const view = setup();
    await flush();
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    const older = deferred();
    const newer = deferred();
    session.validateForm.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    let first: Promise<FormErrors> = Promise.resolve({});
    let second: Promise<FormErrors> = Promise.resolve({});
    act(() => {
      first = view.last().validate({});
      second = view.last().validate({});
    });
    expect(view.last().isValidating).toBe(true);
    await act(async () => {
      newer.resolve({});
      await second;
    });
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
    await act(async () => {
      older.resolve(REQUIRED);
      await expect(first).resolves.toEqual(REQUIRED);
    });
    expect(view.last().errors).toEqual({});
  });

  it("stops validating when the newest call settles while another form is shown", async () => {
    const view = setup();
    await flush();
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    const pending = deferred();
    session.validateForm.mockReturnValueOnce(pending.promise);
    let call: Promise<FormErrors> = Promise.resolve({});
    act(() => {
      call = view.last().validate({});
    });
    expect(view.last().isValidating).toBe(true);
    view.rerender({ type: "ideal" });
    expect(view.last().isValidating).toBe(false);
    await act(async () => {
      pending.resolve(REQUIRED);
      await call;
    });
    view.rerender({ type: "card" });
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
  });

  it("drops an answer that arrives after reset() and clears the errors", async () => {
    const view = setup();
    await flush();
    await act(async () => {
      await view.last().validate({});
    });
    expect(view.last().errors).not.toEqual({});
    act(() => {
      view.last().reset();
    });
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    const pending = deferred();
    session.validateForm.mockReturnValueOnce(pending.promise);
    let call: Promise<FormErrors> = Promise.resolve({});
    act(() => {
      call = view.last().validate({});
    });
    act(() => {
      view.last().reset();
    });
    await act(async () => {
      pending.resolve(REQUIRED);
      await call;
    });
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
  });

  it("does not resolve a validate() started before a session switch into the new session's state", async () => {
    const view = setup();
    await flush();
    const first = view.fake.sessions[0];
    if (!first) throw new Error("no session");
    const pending = deferred();
    first.validateForm.mockReturnValueOnce(pending.promise);
    let call: Promise<FormErrors> = Promise.resolve({});
    act(() => {
      call = view.last().validate({});
    });
    view.rerender({ secret: "secret_b" });
    await flush();
    expect(view.fake.sessions).toHaveLength(2);
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
    await act(async () => {
      pending.resolve(REQUIRED);
      await call;
    });
    expect(view.last()).toMatchObject({ errors: {}, isValidating: false });
  });

  it("shows no errors of a form the saved card change left", async () => {
    const view = setup();
    await flush();
    await act(async () => {
      await view.last().validate({});
    });
    expect(view.last().errors).not.toEqual({});
    view.rerender({ savedId: "pm_1" });
    expect(view.last().errors).toEqual({});
  });

  it("rejects before the session is ready, without a credential in the message", async () => {
    const view = setup();
    const error = await view
      .last()
      .validate({})
      .catch((caughtError: unknown) => caughtError);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error("expected an Error");
    expect(error.message).toBe("validate() was called before the session was ready");
    expect(error.message).not.toContain("secret_a");
    await flush();
  });

  it("rejects with the core error of a destroyed session and stops validating", async () => {
    const view = setup();
    await flush();
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    session.setState("destroyed");
    let caught: unknown;
    await act(async () => {
      caught = await view
        .last()
        .validate({})
        .catch((error: unknown) => error);
    });
    expect(caught).toBeInstanceOf(IntegrationError);
    expect(view.last().isValidating).toBe(false);
  });

  it("keeps no value: the hook result and the console never hold what validate() received", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const view = setup();
    await flush();
    await act(async () => {
      await view.last().validate({ email: SENTINEL, "billing.address.country": SENTINEL });
    });
    const { validate, reset, ...state } = view.last();
    expect(JSON.stringify(state)).not.toContain(SENTINEL);
    expect(typeof validate).toBe("function");
    expect(typeof reset).toBe("function");
    expect(
      JSON.stringify(view.all.map(({ errors, isValidating }) => ({ errors, isValidating }))),
    ).not.toContain(SENTINEL);
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(SENTINEL);
    for (const spy of spies) spy.mockRestore();
  });

  it("keeps validate() stable between renders of the same form", async () => {
    const view = setup();
    await flush();
    const before = view.last().validate;
    await act(async () => {
      await view.last().validate({});
    });
    expect(view.last().validate).toBe(before);
  });

  it("does not update after unmount", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = setup();
    await flush();
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    const pending = deferred();
    session.validateForm.mockReturnValueOnce(pending.promise);
    let call: Promise<FormErrors> = Promise.resolve({});
    act(() => {
      call = view.last().validate({});
    });
    const rendersBefore = view.all.length;
    view.unmount();
    await act(async () => {
      pending.resolve(REQUIRED);
      await call;
    });
    expect(view.all).toHaveLength(rendersBefore);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("throws a plain Error outside PaymentSessionProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Probe(): null {
      useFormValidation("card");
      return null;
    }
    expect(() => render(<Probe />)).toThrow(
      "useFormValidation must be used inside <PaymentSessionProvider>.",
    );
    error.mockRestore();
  });
});

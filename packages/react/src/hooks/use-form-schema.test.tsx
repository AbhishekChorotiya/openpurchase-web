// @vitest-environment jsdom
import type { AvailablePaymentMethod, FormSchema } from "@openpurchase/js";
import { act, render } from "@testing-library/react";
import { StrictMode, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { OpProvider } from "../providers/op-provider.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp, CARD_METHOD } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";
import { useFormSchema, type UseFormSchemaOptions } from "./use-form-schema.js";

type Result = ReturnType<typeof useFormSchema>;

const KLARNA_METHOD: AvailablePaymentMethod = {
  type: "klarna",
  category: "pay_later",
  saveSupport: "no",
  experience: ["redirect"],
};

interface Props {
  readonly type: string;
  readonly options?: UseFormSchemaOptions | undefined;
  readonly secret?: string;
}

function setup(fake = createFakeOp(), initial: Props = { type: "card" }) {
  const results: Result[] = [];
  function Probe(props: Props): null {
    results.push(useFormSchema(props.type, props.options));
    return null;
  }
  function Tree(props: Props) {
    return (
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: props.secret ?? "secret_a" }}>
          <Probe type={props.type} options={props.options} />
        </PaymentSessionProvider>
      </OpProvider>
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

async function withSchema(session: { fetchFormSchema(type: string): Promise<FormSchema> }) {
  return { ...(await session.fetchFormSchema("card")), fields: [] };
}

describe("useFormSchema", () => {
  it("is pending with no schema, then loads", async () => {
    const view = setup();
    expect(view.last()).toEqual({ schema: null, isPending: true, error: undefined });
    await flush();
    expect(view.last().isPending).toBe(false);
    expect(view.last().schema?.paymentMethodType).toBe("card");
    expect(view.last().error).toBeUndefined();
  });

  it("keeps the schema of the same form while a new country loads, and drops a stale answer", async () => {
    const view = setup(createFakeOp(), { type: "card", options: { billingCountry: "US" } });
    await flush();
    const session = view.fake.sessions[0];
    if (!session) throw new Error("no session");
    const first = view.last().schema;
    const de = await withSchema(session.session);
    const holdDe = session.holdSchema();
    const holdFr = session.holdSchema();
    const fr: FormSchema = { ...de, requiresCardFields: !de.requiresCardFields };
    view.rerender({ type: "card", options: { billingCountry: "DE" } });
    await flush();
    expect(view.last()).toMatchObject({ schema: first, isPending: true });
    view.rerender({ type: "card", options: { billingCountry: "FR" } });
    await flush();
    await act(async () => {
      holdFr.resolve(fr);
      await Promise.resolve();
    });
    await flush();
    await act(async () => {
      holdDe.resolve(de);
      await Promise.resolve();
    });
    await flush();
    expect(view.last().schema).toEqual(fr);
    expect(view.last().isPending).toBe(false);
  });

  it("never shows the schema of another type while a new one loads", async () => {
    const fake = createFakeOp();
    const view = setup(fake);
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    act(() => {
      session.setMethods({
        paymentMethods: [CARD_METHOD, KLARNA_METHOD],
        savedPaymentMethods: [],
      });
    });
    await flush();
    const hold = session.holdSchema();
    view.rerender({ type: "klarna" });
    await flush();
    expect(view.last()).toMatchObject({ schema: null, isPending: true });
    for (const seen of view.all) {
      if (seen.schema) expect(["card", "klarna"]).toContain(seen.schema.paymentMethodType);
    }
    await act(async () => {
      hold.resolve();
      await Promise.resolve();
    });
    await flush();
    expect(view.last().schema?.paymentMethodType).toBe("klarna");
    expect(view.last().isPending).toBe(false);
  });

  it("never shows the schema of the previous session while the next one loads", async () => {
    const fake = createFakeOp();
    const view = setup(fake);
    await flush();
    view.rerender({ type: "card", secret: "secret_b" });
    expect(view.last()).toMatchObject({ schema: null, isPending: true });
    await flush();
    expect(fake.sessions).toHaveLength(2);
    expect(fake.sessions[1]?.fetchFormSchema).toHaveBeenCalledTimes(1);
    expect(view.last().schema?.paymentMethodType).toBe("card");
    expect(view.last().isPending).toBe(false);
  });

  it("does not refetch for an equal options object or a list with the same content", async () => {
    const fake = createFakeOp();
    const view = setup(fake, { type: "card", options: { billingCountry: "US" } });
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    const calls = (): number => session.fetchFormSchema.mock.calls.length;
    const before = calls();
    view.rerender({ type: "card", options: { billingCountry: "US" } });
    act(() => {
      session.setMethods({ paymentMethods: [{ ...CARD_METHOD }], savedPaymentMethods: [] });
    });
    act(() => {
      session.setState("busy");
    });
    await flush();
    expect(calls()).toBe(before);
    expect(view.last().isPending).toBe(false);
  });

  it("refetches when the list of methods changes", async () => {
    const fake = createFakeOp();
    setup(fake);
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    const before = session.fetchFormSchema.mock.calls.length;
    act(() => {
      session.setMethods({ paymentMethods: [CARD_METHOD, KLARNA_METHOD], savedPaymentMethods: [] });
    });
    await flush();
    expect(session.fetchFormSchema).toHaveBeenCalledTimes(before + 1);
  });

  it("asks again after a change while the schema is incomplete, and stops once complete", async () => {
    const fake = createFakeOp();
    const view = setup(fake, { type: "klarna" });
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    act(() => {
      session.setMethods({ paymentMethods: [CARD_METHOD, KLARNA_METHOD], savedPaymentMethods: [] });
    });
    await flush();
    const base = await withSchema(session.session);
    const hold = session.holdSchema();
    view.rerender({ type: "klarna", options: { billingCountry: "US" } });
    await flush();
    await act(async () => {
      hold.resolve({ ...base, paymentMethodType: "klarna", complete: false });
      await Promise.resolve();
    });
    await flush();
    expect(view.last().schema?.complete).toBe(false);
    const before = session.fetchFormSchema.mock.calls.length;
    act(() => {
      session.setMethods({ paymentMethods: [CARD_METHOD, KLARNA_METHOD], savedPaymentMethods: [] });
    });
    await flush();
    expect(session.fetchFormSchema).toHaveBeenCalledTimes(before + 1);
    expect(view.last().schema?.complete).toBe(true);
    act(() => {
      session.setMethods({ paymentMethods: [CARD_METHOD, KLARNA_METHOD], savedPaymentMethods: [] });
    });
    await flush();
    expect(session.fetchFormSchema).toHaveBeenCalledTimes(before + 1);
  });

  it("reports an error, keeps no other form's schema, and clears the error on the next request", async () => {
    const fake = createFakeOp();
    const view = setup(fake, { type: "card", options: { billingCountry: "US" } });
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    const hold = session.holdSchema();
    view.rerender({ type: "card", options: { billingCountry: "DE" } });
    await flush();
    const failure = new Error("failed");
    await act(async () => {
      hold.reject(failure);
      await Promise.resolve();
    });
    await flush();
    expect(view.last()).toMatchObject({ isPending: false, error: failure });
    expect(view.last().schema?.paymentMethodType).toBe("card");
    view.rerender({ type: "card", options: { billingCountry: "FR" } });
    expect(view.last().error).toBeUndefined();
    await flush();
    expect(view.last()).toMatchObject({ isPending: false, error: undefined });
  });

  it("settles with the provider's error when the session could not start", async () => {
    const failure = new Error("init failed");
    const fake = createFakeOp(() => {
      throw failure;
    });
    const view = setup(fake);
    await flush();
    expect(view.last()).toEqual({ schema: null, isPending: false, error: failure });
  });

  it("settles with no schema when the SDK is unavailable", async () => {
    const results: Result[] = [];
    function Probe(): null {
      results.push(useFormSchema("card"));
      return null;
    }
    render(
      <OpProvider op={null}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    expect(results[0]).toMatchObject({ schema: null, isPending: true });
    await flush();
    expect(results.at(-1)).toEqual({ schema: null, isPending: false, error: undefined });
  });

  it("does not update after unmount", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = createFakeOp((session) => {
      session.holdSchema();
    });
    const view = setup(fake);
    await flush();
    const rendersBefore = view.all.length;
    view.unmount();
    await flush();
    expect(view.all).toHaveLength(rendersBefore);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("ends with one schema under StrictMode", async () => {
    const fake = createFakeOp();
    const results: Result[] = [];
    function Probe(): ReactElement | null {
      results.push(useFormSchema("card"));
      return null;
    }
    render(
      <StrictMode>
        <OpProvider op={fake.op}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
            <Probe />
          </PaymentSessionProvider>
        </OpProvider>
      </StrictMode>,
    );
    await flush();
    expect(results.at(-1)?.isPending).toBe(false);
    expect(results.at(-1)?.schema?.paymentMethodType).toBe("card");
  });

  it("throws a plain Error outside PaymentSessionProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Probe(): null {
      useFormSchema("card");
      return null;
    }
    expect(() => render(<Probe />)).toThrow(
      "useFormSchema must be used inside <PaymentSessionProvider>.",
    );
    error.mockRestore();
  });
});

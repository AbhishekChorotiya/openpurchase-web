// @vitest-environment jsdom
import { IntegrationError, type ElementsOptions } from "@openpurchase/js";
import { act, render, screen } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { OpProvider } from "./op-provider.js";
import { PaymentSessionProvider } from "./payment-session-provider.js";
import { createFakeOp, type FakeOp } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";
import { usePaymentSession } from "./use-payment-session.js";

function Probe() {
  const { state, session, error } = usePaymentSession();
  return (
    <p data-testid="probe">
      {state}:{session?.id ?? "none"}:{error instanceof Error ? error.message : ""}
    </p>
  );
}

interface TreeProps {
  readonly fake: FakeOp;
  readonly secret?: string;
  readonly elementsOptions?: ElementsOptions;
  readonly children?: ReactNode;
}

function Tree({ fake, secret = "secret_a", elementsOptions, children }: TreeProps) {
  return (
    <OpProvider op={fake.op}>
      <PaymentSessionProvider
        sessionOptions={{ clientSecret: secret }}
        {...(elementsOptions ? { elementsOptions } : {})}
      >
        {children ?? <Probe />}
      </PaymentSessionProvider>
    </OpProvider>
  );
}

const text = () => screen.getByTestId("probe").textContent;

describe("PaymentSessionProvider", () => {
  it("is loading first, then ready with one init for the credential", async () => {
    const fake = createFakeOp();
    render(<Tree fake={fake} />);
    expect(text()).toBe("loading:none:");
    await flush();
    expect(text()).toBe("ready:pay_fake:");
    expect(fake.init).toHaveBeenCalledTimes(1);
    expect(fake.calls[0]).toMatchObject({ clientSecret: "secret_a" });
    expect(fake.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(fake.sessions[0]?.elementsCall).toHaveBeenCalledTimes(1);
  });

  it("initialises with an sdkAuthorization credential", async () => {
    const fake = createFakeOp();
    render(
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ sdkAuthorization: "auth_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    await flush();
    expect(fake.calls[0]).toMatchObject({ sdkAuthorization: "auth_a" });
    expect(fake.calls[0]).not.toHaveProperty("clientSecret");
  });

  it("starts nothing while OpProvider has no instance", async () => {
    render(
      <OpProvider op={Promise.resolve(null)}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    await flush();
    expect(text()).toBe("loading:none:");
  });

  it("under StrictMode starts one session and destroys none", async () => {
    const fake = createFakeOp();
    render(
      <StrictMode>
        <Tree fake={fake} />
      </StrictMode>,
    );
    await flush();
    expect(fake.init).toHaveBeenCalledTimes(1);
    expect(fake.sessions).toHaveLength(1);
    expect(fake.sessions[0]?.destroy).not.toHaveBeenCalled();
    expect(text()).toBe("ready:pay_fake:");
  });

  it("destroys the session on unmount", async () => {
    const fake = createFakeOp();
    const { unmount } = render(<Tree fake={fake} />);
    await flush();
    unmount();
    await flush();
    expect(fake.sessions[0]?.destroy).toHaveBeenCalledTimes(1);
  });

  it("aborts the pending init and destroys a session that resolves after unmount", async () => {
    let release: () => void = () => undefined;
    const fake = createFakeOp(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { unmount } = render(<Tree fake={fake} />);
    await flush();
    unmount();
    await flush();
    expect(fake.calls[0]?.signal?.aborted).toBe(true);
    release();
    await flush();
    expect(fake.sessions[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("destroys the old session immediately on a credential change and inits the new one", async () => {
    const fake = createFakeOp();
    const { rerender } = render(<Tree fake={fake} secret="secret_a" />);
    await flush();
    rerender(<Tree fake={fake} secret="secret_b" />);
    expect(text()).toBe("loading:none:");
    expect(fake.sessions[0]?.destroy).toHaveBeenCalledTimes(1);
    await flush();
    expect(fake.init).toHaveBeenCalledTimes(2);
    expect(fake.calls[1]).toMatchObject({ clientSecret: "secret_b" });
    expect(text()).toBe("ready:pay_fake:");
  });

  it("never shows destroyed to consumers while the credential switches", async () => {
    const fake = createFakeOp();
    const seen: string[] = [];
    function Spy() {
      const { state } = usePaymentSession();
      seen.push(state);
      return <p data-testid="probe">{state}</p>;
    }
    const { rerender } = render(
      <Tree fake={fake} secret="secret_a">
        <Spy />
      </Tree>,
    );
    await flush();
    rerender(
      <Tree fake={fake} secret="secret_b">
        <Spy />
      </Tree>,
    );
    await flush();
    expect(fake.sessions[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(seen).not.toContain("destroyed");
    expect(text()).toBe("ready");
  });

  it("keeps only the latest session when the credential goes A, B, A quickly", async () => {
    const releases: (() => void)[] = [];
    const fake = createFakeOp(
      () =>
        new Promise<void>((resolve) => {
          releases.push(resolve);
        }),
    );
    const { rerender } = render(<Tree fake={fake} secret="secret_a" />);
    await flush();
    rerender(<Tree fake={fake} secret="secret_b" />);
    await flush();
    rerender(<Tree fake={fake} secret="secret_a" />);
    await flush();
    expect(fake.calls.map((call) => call.signal?.aborted)).toEqual([true, true, false]);
    await act(async () => {
      for (const release of releases) release();
      await Promise.resolve();
    });
    await flush();
    const [first, second, third] = fake.sessions;
    expect(first?.destroy).toHaveBeenCalledTimes(1);
    expect(second?.destroy).toHaveBeenCalledTimes(1);
    expect(third?.destroy).not.toHaveBeenCalled();
    expect(text()).toBe("ready:pay_fake:");
  });

  it("goes to error without throwing when init rejects, and never puts the credential in the message", async () => {
    const fake = createFakeOp(() => {
      throw new IntegrationError("invalid_option", "initPaymentSession(): malformed credential.");
    });
    render(<Tree fake={fake} secret="secret_value_123" />);
    await flush();
    expect(text()).toBe("error:none:initPaymentSession(): malformed credential.");
    expect(text()).not.toContain("secret_value_123");
  });

  it("goes to error when session.elements() throws invalid_option", async () => {
    const fake = createFakeOp((session) => {
      session.elementsCall.mockImplementation(() => {
        throw new IntegrationError("invalid_option", "bad elements options");
      });
    });
    render(<Tree fake={fake} />);
    await flush();
    expect(text()).toBe("error:pay_fake:bad elements options");
  });

  it("calls session.elements(elementsOptions) once and elements.update on a change only", async () => {
    const fake = createFakeOp();
    const first: ElementsOptions = { locale: "en" };
    const { rerender } = render(<Tree fake={fake} elementsOptions={first} />);
    await flush();
    const session = fake.sessions[0];
    expect(session?.elementsCall).toHaveBeenCalledTimes(1);
    expect(session?.elementsCall).toHaveBeenCalledWith(first);
    expect(session?.update).not.toHaveBeenCalled();

    // A new object with the same content does not update.
    rerender(<Tree fake={fake} elementsOptions={{ locale: "en" }} />);
    await flush();
    expect(session?.update).not.toHaveBeenCalled();

    const next: ElementsOptions = { locale: "de" };
    rerender(<Tree fake={fake} elementsOptions={next} />);
    await flush();
    expect(session?.update).toHaveBeenCalledTimes(1);
    expect(session?.update).toHaveBeenCalledWith(next);
    expect(session?.elementsCall).toHaveBeenCalledTimes(1);
  });

  it("goes to error when elements.update throws", async () => {
    const fake = createFakeOp((session) => {
      session.update.mockImplementation(() => {
        throw new IntegrationError("invalid_option", "update failed");
      });
    });
    const { rerender } = render(<Tree fake={fake} elementsOptions={{ locale: "en" }} />);
    await flush();
    rerender(<Tree fake={fake} elementsOptions={{ locale: "de" }} />);
    await flush();
    expect(text()).toBe("error:pay_fake:update failed");
  });

  it("holds no listener of its own on the session", async () => {
    const fake = createFakeOp();
    const { unmount } = render(<Tree fake={fake} />);
    await flush();
    const session = fake.sessions[0];
    unmount();
    expect(session?.unsubscribeMethods).not.toHaveBeenCalled();
  });

  it("starts a new session after a real unmount", async () => {
    const fake = createFakeOp();
    const first = render(<Tree fake={fake} />);
    await flush();
    first.unmount();
    await flush();
    render(<Tree fake={fake} />);
    await flush();
    expect(fake.init).toHaveBeenCalledTimes(2);
    expect(fake.sessions[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(fake.sessions[1]?.destroy).not.toHaveBeenCalled();
  });
});

describe("usePaymentSession", () => {
  function Live() {
    const { state, snapshot } = usePaymentSession();
    return (
      <p data-testid="probe">
        {state}:{snapshot?.state ?? "none"}
      </p>
    );
  }

  async function renderLive(fake: FakeOp) {
    const view = render(
      <Tree fake={fake}>
        <Live />
      </Tree>,
    );
    await flush();
    const session = fake.sessions[0];
    if (!session) throw new Error("no session");
    return { ...view, session };
  }

  it("follows the session after any change, with no refresh call", async () => {
    const fake = createFakeOp();
    const { session } = await renderLive(fake);
    expect(text()).toBe("ready:ready");
    act(() => {
      session.setState("completed");
    });
    expect(text()).toBe("completed:completed");
    act(() => {
      session.setState("expired");
    });
    expect(text()).toBe("expired:expired");
  });

  it("shows busy during a confirm and ready again after", async () => {
    const fake = createFakeOp();
    const { session } = await renderLive(fake);
    act(() => {
      session.setState("busy");
    });
    expect(text()).toBe("busy:busy");
    act(() => {
      session.setState("ready");
    });
    expect(text()).toBe("ready:ready");
  });

  it("shows destroyed once the session is torn down", async () => {
    const fake = createFakeOp();
    const { session } = await renderLive(fake);
    act(() => {
      session.setState("destroyed");
    });
    expect(text()).toBe("destroyed:destroyed");
  });

  it("returns a new snapshot object per publish, even with equal content, and renders once per change", async () => {
    const fake = createFakeOp();
    const seen: unknown[] = [];
    function Spy() {
      const { snapshot } = usePaymentSession();
      seen.push(snapshot);
      return null;
    }
    const { session } = await (async () => {
      render(
        <Tree fake={fake}>
          <Spy />
        </Tree>,
      );
      await flush();
      return { session: fake.sessions[0] };
    })();
    if (!session) throw new Error("no session");
    const before = seen.length;
    act(() => {
      session.publish();
    });
    expect(seen).toHaveLength(before + 1);
    const [last, previous] = [seen.at(-1), seen.at(-2)];
    expect(last).not.toBe(previous);
    expect(last).toEqual(previous);
  });

  it("lets a provider error outrank the live state", async () => {
    const fake = createFakeOp((session) => {
      session.elementsCall.mockImplementation(() => {
        throw new IntegrationError("invalid_option", "bad options");
      });
    });
    await renderLive(fake);
    expect(text()).toBe("error:ready");
  });

  it("keeps error after elements.update failed, whatever the live state does", async () => {
    const fake = createFakeOp((session) => {
      session.update.mockImplementation(() => {
        throw new IntegrationError("invalid_option", "update failed");
      });
    });
    const view = render(
      <Tree fake={fake} elementsOptions={{ locale: "en" }}>
        <Live />
      </Tree>,
    );
    await flush();
    view.rerender(
      <Tree fake={fake} elementsOptions={{ locale: "de" }}>
        <Live />
      </Tree>,
    );
    await flush();
    expect(text()).toBe("error:ready");
    act(() => {
      fake.sessions[0]?.setState("completed");
    });
    expect(text()).toBe("error:completed");
  });

  it("unsubscribes on unmount; under StrictMode every subscribe is matched", async () => {
    const fake = createFakeOp();
    const view = render(
      <StrictMode>
        <Tree fake={fake}>
          <Live />
        </Tree>
      </StrictMode>,
    );
    await flush();
    const session = fake.sessions[0];
    expect(session?.listenerCount()).toBe(2);
    view.unmount();
    expect(session?.listenerCount()).toBe(0);
  });

  it("throws a plain Error outside PaymentSessionProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(
      "usePaymentSession must be used inside <PaymentSessionProvider>.",
    );
    error.mockRestore();
  });
});

// @vitest-environment jsdom
import type { PaymentSession, PaymentSessionSnapshot } from "@openpurchase/js";
import { act, render, screen, waitFor } from "@testing-library/react";
import {
  Component,
  StrictMode,
  useCallback,
  useLayoutEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi, type MockInstance } from "vitest";

import { OpProvider } from "../providers/op-provider.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp, type FakeOp } from "../fake-op.fixtures.js";
import { usePaymentSession } from "../providers/use-payment-session.js";
import { usePaymentSessionSelector } from "./use-payment-session-selector.js";

type Snapshot = PaymentSessionSnapshot | null;

function stateOf(snapshot: Snapshot): string {
  return snapshot?.state ?? "none";
}

function stateObject(snapshot: Snapshot): { readonly state: string } {
  return { state: stateOf(snapshot) };
}

function sameState(previous: { state: string }, next: { state: string }): boolean {
  return previous.state === next.state;
}

/** Renders its children once the provider's session exists. */
function Ready({ children }: { readonly children: ReactNode }): ReactElement | null {
  const { session } = usePaymentSession();
  return session ? <>{children}</> : null;
}

function tree(fake: FakeOp, children: ReactNode, clientSecret = "secret_a"): ReactElement {
  return (
    <OpProvider op={fake.op}>
      <PaymentSessionProvider sessionOptions={{ clientSecret }}>{children}</PaymentSessionProvider>
    </OpProvider>
  );
}

async function ready(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId("probe")).toBeTruthy();
  });
}

/**
 * Waits until the rendered hooks listen to the first session. Their text is in the DOM before the effects that subscribe have run,
 * and a change published in between shows only once they do, so a test that reads right after a change waits for this first.
 */
async function subscribed(fake: FakeOp): Promise<void> {
  await waitFor(() => {
    expect(fake.sessions[0]?.listenerCount()).toBeGreaterThan(0);
  });
}

function mutedErrors(): MockInstance<Console["error"]> {
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
}

describe("usePaymentSessionSelector", () => {
  it("renders only when its slice changes", async () => {
    const fake = createFakeOp();
    const renders = vi.fn();
    function Probe() {
      renders();
      return <p data-testid="probe">{usePaymentSessionSelector(stateOf)}</p>;
    }
    render(tree(fake, <Probe />));
    expect(screen.getByTestId("probe").textContent).toBe("none");
    await waitFor(() => {
      expect(screen.getByTestId("probe").textContent).toBe("ready");
    });
    await subscribed(fake);
    await act(async () => {
      await Promise.resolve();
    });
    const before = renders.mock.calls.length;
    act(() => {
      fake.sessions[0]?.publish();
    });
    expect(renders.mock.calls.length).toBe(before);
    act(() => {
      fake.sessions[0]?.setState("busy");
    });
    expect(screen.getByTestId("probe").textContent).toBe("busy");
    expect(renders.mock.calls.length).toBe(before + 1);
  });

  it("is matched by one unsubscribe per subscribe under StrictMode", async () => {
    const subscribes: MockInstance<PaymentSession["subscribe"]>[] = [];
    const fake = createFakeOp((created) => {
      subscribes.push(vi.spyOn(created.session, "subscribe"));
    });
    const select = vi.fn(stateOf);
    function Probe() {
      return <p data-testid="probe">{usePaymentSessionSelector(select)}</p>;
    }
    const { unmount } = render(
      <StrictMode>
        {tree(
          fake,
          <Ready>
            <Probe />
          </Ready>,
        )}
      </StrictMode>,
    );
    await ready();
    const session = fake.sessions[0];
    // Every listener still registered was subscribed once; the rest were released.
    expect(
      (subscribes[0]?.mock.calls.length ?? 0) -
        (session?.unsubscribeSnapshot.mock.calls.length ?? 0),
    ).toBe(session?.listenerCount());
    const calls = select.mock.calls.length;
    act(() => {
      session?.setState("busy");
    });
    expect(select.mock.calls.length - calls).toBeLessThanOrEqual(4);
    unmount();
    expect(session?.listenerCount()).toBe(0);
    expect(session?.unsubscribeSnapshot).toHaveBeenCalledTimes(
      subscribes[0]?.mock.calls.length ?? -1,
    );
  });

  it("counts one listener for the hook alone and none after unmount", async () => {
    const fake = createFakeOp();
    function Probe() {
      return <p data-testid="probe">{usePaymentSessionSelector(stateOf)}</p>;
    }
    function Gate() {
      const { session } = usePaymentSession();
      return session ? <Probe /> : null;
    }
    const { unmount } = render(tree(fake, <Gate />));
    await ready();
    const session = fake.sessions[0];
    // The gate's `usePaymentSession` adds two; the selector adds one. The rendered probe does not mean the subscriptions are in yet:
    // they are added by effects, which a loaded machine may run later, so the count is awaited, not read once.
    await waitFor(() => {
      expect(session?.listenerCount()).toBe(3);
    });
    unmount();
    expect(session?.listenerCount()).toBe(0);
    expect(session?.unsubscribeSnapshot).toHaveBeenCalledTimes(3);
  });

  describe("server snapshot", () => {
    async function hydrate(select: (snapshot: Snapshot) => unknown): Promise<void> {
      const fake = createFakeOp();
      function Probe() {
        const value = usePaymentSessionSelector(select, Object.is);
        return <p data-testid="probe">{JSON.stringify(value)}</p>;
      }
      const server = renderToString(
        <OpProvider op={Promise.resolve(null)}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
            <Probe />
          </PaymentSessionProvider>
        </OpProvider>,
      );
      const expected = JSON.stringify(select(null));
      expect(server).toContain(expected.replaceAll('"', "&quot;"));
      const container = document.createElement("div");
      container.innerHTML = server;
      document.body.append(container);
      const errors = mutedErrors();
      const recoverable = vi.fn();
      let root: ReturnType<typeof hydrateRoot> | undefined;
      act(() => {
        root = hydrateRoot(container, tree(fake, <Probe />), { onRecoverableError: recoverable });
      });
      expect(container.textContent).toBe(expected);
      await waitFor(() => {
        expect(container.textContent).toContain("ready");
      });
      expect(errors).not.toHaveBeenCalled();
      expect(recoverable).not.toHaveBeenCalled();
      act(() => {
        root?.unmount();
      });
      errors.mockRestore();
      container.remove();
    }

    it("equals the first client render for a primitive selector", async () => {
      await hydrate(stateOf);
    });

    it("equals the first client render for a selector that returns a new object", async () => {
      await hydrate(stateObject);
    });

    it("stays stable when the parent re-renders during hydration with a new-object selector", () => {
      const fake = createFakeOp();
      function Parent() {
        const [count, setCount] = useState(0);
        const value = usePaymentSessionSelector(stateObject);
        return (
          <button
            type="button"
            data-testid="probe"
            onClick={() => {
              setCount(count + 1);
            }}
          >
            {`${value.state}:${count}`}
          </button>
        );
      }
      const container = document.createElement("div");
      container.innerHTML = renderToString(
        <OpProvider op={Promise.resolve(null)}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
            <Parent />
          </PaymentSessionProvider>
        </OpProvider>,
      );
      document.body.append(container);
      const errors = mutedErrors();
      let root: ReturnType<typeof hydrateRoot> | undefined;
      act(() => {
        root = hydrateRoot(container, tree(fake, <Parent />));
      });
      act(() => {
        screen.getByTestId("probe").click();
      });
      expect(errors).not.toHaveBeenCalled();
      act(() => {
        root?.unmount();
      });
      errors.mockRestore();
      container.remove();
    });
  });

  describe("a selector that returns a new object", () => {
    it("never loops, warns or caches wrongly; renders once per changed slice", async () => {
      const fake = createFakeOp();
      const errors = mutedErrors();
      const renders = vi.fn();
      function Probe() {
        renders();
        return <p data-testid="probe">{usePaymentSessionSelector(stateObject).state}</p>;
      }
      render(tree(fake, <Probe />));
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("ready");
      });
      await subscribed(fake);
      // Settle the provider's own follow-up renders before counting.
      await act(async () => {
        await Promise.resolve();
      });
      const before = renders.mock.calls.length;
      act(() => {
        fake.sessions[0]?.setState("busy");
      });
      expect(renders.mock.calls.length).toBe(before + 1);
      // Without `isEqual` every publish yields a new object: the documented cost.
      act(() => {
        fake.sessions[0]?.publish();
      });
      expect(renders.mock.calls.length).toBe(before + 2);
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it("causes no render for an equal slice when isEqual says so", async () => {
      const fake = createFakeOp();
      const renders = vi.fn();
      function Probe() {
        renders();
        return <p data-testid="probe">{usePaymentSessionSelector(stateObject, sameState).state}</p>;
      }
      render(tree(fake, <Probe />));
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("ready");
      });
      await subscribed(fake);
      // Settle the provider's own follow-up renders before counting.
      await act(async () => {
        await Promise.resolve();
      });
      const before = renders.mock.calls.length;
      act(() => {
        fake.sessions[0]?.publish();
      });
      expect(renders.mock.calls.length).toBe(before);
      act(() => {
        fake.sessions[0]?.setState("busy");
      });
      expect(renders.mock.calls.length).toBe(before + 1);
    });

    it("keeps the returned reference when the parent re-renders with a new inline selector", async () => {
      const fake = createFakeOp();
      const seen: object[] = [];
      function Probe() {
        const [count, setCount] = useState(0);
        const value = usePaymentSessionSelector(
          (snapshot) => ({ state: stateOf(snapshot) }),
          (previous, next) => previous.state === next.state,
        );
        seen.push(value);
        return (
          <button
            type="button"
            data-testid="probe"
            onClick={() => {
              setCount(count + 1);
            }}
          >
            {`${value.state}:${count}`}
          </button>
        );
      }
      render(tree(fake, <Probe />));
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("ready:0");
      });
      act(() => {
        screen.getByTestId("probe").click();
      });
      expect(screen.getByTestId("probe").textContent).toBe("ready:1");
      expect(seen.at(-1)).toBe(seen.at(-2));
    });
  });

  it("recomputes when select changes while the snapshot stays the same", async () => {
    const fake = createFakeOp();
    function Probe() {
      const [isUpper, setIsUpper] = useState(false);
      const select = useCallback(
        (snapshot: Snapshot) => (isUpper ? stateOf(snapshot).toUpperCase() : stateOf(snapshot)),
        [isUpper],
      );
      return (
        <button
          type="button"
          data-testid="probe"
          onClick={() => {
            setIsUpper(true);
          }}
        >
          {usePaymentSessionSelector(select)}
        </button>
      );
    }
    render(
      tree(
        fake,
        <Ready>
          <Probe />
        </Ready>,
      ),
    );
    await ready();
    expect(screen.getByTestId("probe").textContent).toBe("ready");
    act(() => {
      screen.getByTestId("probe").click();
    });
    expect(screen.getByTestId("probe").textContent).toBe("READY");
  });

  describe("unsubscribing during a publish", () => {
    it("does not call a consumer a sibling's render unmounted", async () => {
      const fake = createFakeOp();
      const secondRenders = vi.fn();
      const errors = mutedErrors();
      function Second() {
        secondRenders();
        return <span data-testid="second">{usePaymentSessionSelector(stateOf)}</span>;
      }
      function First() {
        const state = usePaymentSessionSelector(stateOf);
        return <div data-testid="probe">{state === "busy" ? "gone" : <Second />}</div>;
      }
      render(
        tree(
          fake,
          <Ready>
            <First />
          </Ready>,
        ),
      );
      await ready();
      const rendersBefore = secondRenders.mock.calls.length;
      act(() => {
        fake.sessions[0]?.setState("busy");
      });
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("gone");
      });
      expect(secondRenders.mock.calls.length).toBe(rendersBefore);
      expect(errors).not.toHaveBeenCalled();
      expect(fake.sessions[0]?.listenerCount()).toBe(3);
      errors.mockRestore();
    });

    it("lets a consumer mounted during a publish wait for the next one", async () => {
      const fake = createFakeOp();
      const selected = vi.fn(stateOf);
      function Late() {
        return <span data-testid="late">{usePaymentSessionSelector(selected)}</span>;
      }
      function Trigger() {
        const state = usePaymentSessionSelector(stateOf);
        return <div data-testid="probe">{state === "ready" ? state : <Late />}</div>;
      }
      render(
        tree(
          fake,
          <Ready>
            <Trigger />
          </Ready>,
        ),
      );
      await ready();
      // `ready()` can resolve before React ran the consumers' subscribe effects (they are scheduled outside `act`, so `act` does not
      // flush them); a publish before that is caught when they do run. So each step waits for what it should show, never reads at once.
      act(() => {
        fake.sessions[0]?.setState("busy");
      });
      await waitFor(() => {
        expect(screen.getByTestId("late").textContent).toBe("busy");
      });
      act(() => {
        fake.sessions[0]?.setState("expired");
      });
      await waitFor(() => {
        expect(screen.getByTestId("late").textContent).toBe("expired");
      });
    });
  });

  it("catches a publish between render and subscribe", async () => {
    const fake = createFakeOp();
    function Early() {
      useLayoutEffect(() => {
        fake.sessions[0]?.setState("expired");
      }, []);
      return null;
    }
    function Reader() {
      return <p data-testid="probe">{usePaymentSessionSelector(stateOf)}</p>;
    }
    function Mount() {
      const [isShown, setShown] = useState(false);
      return (
        <>
          <button
            type="button"
            data-testid="mount"
            onClick={() => {
              setShown(true);
            }}
          />
          {isShown ? (
            <>
              <Early />
              <Reader />
            </>
          ) : null}
        </>
      );
    }
    render(
      tree(
        fake,
        <Ready>
          <Mount />
        </Ready>,
      ),
    );
    await waitFor(() => {
      expect(screen.getByTestId("mount")).toBeTruthy();
    });
    act(() => {
      screen.getByTestId("mount").click();
    });
    expect(screen.getByTestId("probe").textContent).toBe("expired");
  });

  describe("session", () => {
    it("gives select(null) before the session, then the live snapshot, then the destroyed one", async () => {
      const fake = createFakeOp();
      function Probe() {
        return <p data-testid="probe">{usePaymentSessionSelector(stateOf)}</p>;
      }
      render(tree(fake, <Probe />));
      expect(screen.getByTestId("probe").textContent).toBe("none");
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("ready");
      });
      await subscribed(fake);
      act(() => {
        fake.sessions[0]?.destroy();
      });
      expect(screen.getByTestId("probe").textContent).toBe("destroyed");
    });

    it("re-derives from the new session after a credential switch and releases the old listener", async () => {
      const fake = createFakeOp();
      function Probe() {
        const { session } = usePaymentSession();
        const value = usePaymentSessionSelector(stateOf);
        return <p data-testid="probe">{`${session?.id ?? "-"}:${value}`}</p>;
      }
      const { rerender } = render(tree(fake, <Probe />, "secret_a"));
      await waitFor(() => {
        expect(screen.getByTestId("probe").textContent).toBe("pay_fake:ready");
      });
      const first = fake.sessions[0];
      await subscribed(fake);
      act(() => {
        first?.setState("busy");
      });
      expect(screen.getByTestId("probe").textContent).toBe("pay_fake:busy");
      rerender(tree(fake, <Probe />, "secret_b"));
      await waitFor(() => {
        expect(fake.sessions).toHaveLength(2);
        expect(screen.getByTestId("probe").textContent).toBe("pay_fake:ready");
      });
      const second = fake.sessions[1];
      expect(first?.listenerCount()).toBe(0);
      // The new text is in the DOM before the effects that subscribe to the new session have run, so the count is awaited.
      await waitFor(() => {
        expect(second?.listenerCount()).toBe(3);
      });
      expect(first?.unsubscribeSnapshot.mock.calls.length).toBeGreaterThanOrEqual(3);
      act(() => {
        second?.setState("expired");
      });
      expect(screen.getByTestId("probe").textContent).toBe("pay_fake:expired");
    });
  });

  describe("errors", () => {
    class Boundary extends Component<{ children: ReactNode }, { message: string | null }> {
      override state: { message: string | null } = { message: null };
      static getDerivedStateFromError(error: Error): { message: string } {
        return { message: error.message };
      }
      override render(): ReactNode {
        return this.state.message === null ? (
          this.props.children
        ) : (
          <p data-testid="caught">{this.state.message}</p>
        );
      }
    }

    it("sends a throwing select to the nearest error boundary", async () => {
      const fake = createFakeOp();
      const errors = mutedErrors();
      function Probe() {
        usePaymentSessionSelector((snapshot: Snapshot) => {
          if (snapshot) throw new Error("select failed");
          return null;
        });
        return null;
      }
      render(
        tree(
          fake,
          <Boundary>
            <Probe />
          </Boundary>,
        ),
      );
      await waitFor(() => {
        expect(screen.getByTestId("caught").textContent).toBe("select failed");
      });
      errors.mockRestore();
    });

    it("sends a throwing isEqual to the nearest error boundary", async () => {
      const fake = createFakeOp();
      const errors = mutedErrors();
      function Probe() {
        usePaymentSessionSelector(stateObject, () => {
          throw new Error("isEqual failed");
        });
        return null;
      }
      render(
        tree(
          fake,
          <Boundary>
            <Probe />
          </Boundary>,
        ),
      );
      await waitFor(() => {
        expect(screen.getByTestId("caught").textContent).toBe("isEqual failed");
      });
      errors.mockRestore();
    });

    it("throws a plain Error outside PaymentSessionProvider", () => {
      const errors = mutedErrors();
      function Probe() {
        usePaymentSessionSelector(stateOf);
        return null;
      }
      expect(() => render(<Probe />)).toThrow(
        "usePaymentSessionSelector must be used inside <PaymentSessionProvider>.",
      );
      errors.mockRestore();
    });
  });
});

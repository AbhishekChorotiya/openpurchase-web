// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Card } from "./elements/card.js";
import { ExpressCheckoutElement } from "./elements/express-checkout-element.js";
import { OpProvider } from "./providers/op-provider.js";
import { PaymentSessionProvider } from "./providers/payment-session-provider.js";
import { createFakeOp } from "./fake-op.fixtures.js";
import { flush } from "./wait.fixtures.js";
import { usePaymentSession } from "./providers/use-payment-session.js";

describe("hydration", () => {
  it("matches the server markup with no hydration warnings, then mounts the element", async () => {
    const fake = createFakeOp();
    const tree = (
      <StrictMode>
        <OpProvider op={Promise.resolve(fake.op)}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
            <Card fallbackHeight={44} />
            <ExpressCheckoutElement />
          </PaymentSessionProvider>
        </OpProvider>
      </StrictMode>
    );
    // The server has no instance (`loadOpenPurchase()` resolves null there).
    const html = renderToString(
      <OpProvider op={Promise.resolve(null)}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Card fallbackHeight={44} />
          <ExpressCheckoutElement />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(container, tree, { onRecoverableError: recoverable });
    });
    await flush();
    expect(errors).not.toHaveBeenCalled();
    expect(recoverable).not.toHaveBeenCalled();
    expect(fake.init).toHaveBeenCalledTimes(1);
    expect(fake.sessions[0]?.created.map((element) => element.type)).toEqual([
      "card",
      "expressCheckout",
    ]);
    act(() => {
      root?.unmount();
    });
    errors.mockRestore();
    container.remove();
  });

  it("hydrates a consumer of usePaymentSession with no warning, loading then live", async () => {
    const fake = createFakeOp();
    function Probe() {
      const { state, snapshot } = usePaymentSession();
      return <p>{`${state}:${snapshot?.state ?? "none"}`}</p>;
    }
    const server = (
      <OpProvider op={Promise.resolve(null)}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>
    );
    const html = renderToString(server);
    expect(html).toContain("loading:none");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(
        container,
        <OpProvider op={Promise.resolve(fake.op)}>
          <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
            <Probe />
          </PaymentSessionProvider>
        </OpProvider>,
        { onRecoverableError: recoverable },
      );
    });
    expect(container.textContent).toBe("loading:none");
    await flush();
    expect(errors).not.toHaveBeenCalled();
    expect(recoverable).not.toHaveBeenCalled();
    expect(container.textContent).toBe("ready:ready");
    act(() => {
      root?.unmount();
    });
    errors.mockRestore();
    container.remove();
  });

  it("hydrates with the provider's error state when OpProvider failed, no mismatch", async () => {
    function Probe() {
      const { state } = usePaymentSession();
      return <p>{state}</p>;
    }
    const failing = Promise.reject(new Error("load failed"));
    failing.catch(() => undefined);
    const tree = (
      <OpProvider op={failing}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <OpProvider op={Promise.resolve(null)}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    document.body.append(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(container, tree, { onRecoverableError: recoverable });
    });
    await flush();
    expect(errors).not.toHaveBeenCalled();
    expect(recoverable).not.toHaveBeenCalled();
    expect(container.textContent).toBe("error");
    act(() => {
      root?.unmount();
    });
    errors.mockRestore();
    container.remove();
  });
});

// @vitest-environment jsdom
import type {
  ExpressCheckoutApproveEvent,
  ExpressCheckoutElement as ExpressCheckoutHandle,
} from "@openpurchase/js";
import { act, render, screen } from "@testing-library/react";
import { Component, StrictMode, createRef, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { Card } from "./card.js";
import { ExpressCheckoutElement } from "./express-checkout-element.js";
import { OpProvider } from "./op-provider.js";
import { PaymentElement } from "./payment-element.js";
import { PaymentSessionProvider } from "./payment-session-provider.js";
import { createFakeOp, type FakeOp } from "./fake-op.fixtures.js";
import { flush } from "./wait.fixtures.js";

function Tree({ fake, children }: { fake: FakeOp; children: ReactNode }) {
  return (
    <OpProvider op={fake.op}>
      <PaymentSessionProvider options={{ clientSecret: "secret_a" }}>
        {children}
      </PaymentSessionProvider>
    </OpProvider>
  );
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? (
      <p data-testid="caught">{this.state.error.message}</p>
    ) : (
      this.props.children
    );
  }
}

const frame = (fake: FakeOp, ui: ReactNode) => <Tree fake={fake}>{ui}</Tree>;

function approveEvent(): ExpressCheckoutApproveEvent {
  return {
    wallet: "google_pay",
    requested: { email: false, phone: false, billingAddress: false, shippingAddress: false },
    confirm: vi.fn(),
  };
}

describe("ExpressCheckoutElement", () => {
  it("renders an empty placeholder with no height unless fallbackHeight is given, and no iframe", () => {
    const fake = createFakeOp();
    const { container, rerender } = render(frame(fake, <ExpressCheckoutElement />));
    const div = container.querySelector<HTMLElement>('[data-op-element="expressCheckout"]');
    expect(div?.style.minHeight).toBe("");
    expect(div?.childElementCount).toBe(0);
    rerender(frame(fake, <ExpressCheckoutElement fallbackHeight={48} />));
    expect(div?.style.minHeight).toBe("48px");
  });

  it("creates the element with its options, mounts it and drops the height once ready, also with no wallet", async () => {
    const fake = createFakeOp();
    const options = { order: ["google_pay", "apple_pay"], confirmation: "manual" } as const;
    const { container } = render(
      frame(fake, <ExpressCheckoutElement options={options} fallbackHeight={48} />),
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(element?.type).toBe("expressCheckout");
    expect(element?.options).toEqual(options);
    const div = container.querySelector<HTMLElement>('[data-op-element="expressCheckout"]');
    expect(element?.mount).toHaveBeenCalledWith(div);
    expect(div?.style.minHeight).toBe("48px");
    act(() => {
      element?.emit("ready", { wallets: [] });
    });
    expect(div?.style.minHeight).toBe("");
  });

  it("applies wallets, order, buttons and collect live without recreating, and sends undefined for a removed one", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      frame(fake, <ExpressCheckoutElement options={{ order: ["apple_pay"] }} />),
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(
      frame(
        fake,
        <ExpressCheckoutElement
          options={{
            order: ["apple_pay"],
            wallets: { paypal: "hide" },
            buttons: { height: 48, theme: "dark" },
            collect: { email: true },
          }}
        />,
      ),
    );
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update).toHaveBeenCalledWith({
      wallets: { paypal: "hide" },
      buttons: { height: 48, theme: "dark" },
      collect: { email: true },
    });
    rerender(
      frame(
        fake,
        <ExpressCheckoutElement
          options={{
            order: ["apple_pay"],
            wallets: { paypal: "hide" },
            buttons: { height: 48, theme: "dark" },
          }}
        />,
      ),
    );
    expect(element?.update).toHaveBeenLastCalledWith({ collect: undefined });
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("recreates on a confirmation change only, destroying the old element first and never sending confirmation", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <ExpressCheckoutElement />));
    await flush();
    rerender(frame(fake, <ExpressCheckoutElement options={{ confirmation: "auto" }} />));
    await flush();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
    rerender(frame(fake, <ExpressCheckoutElement options={{ confirmation: "manual" }} />));
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    expect(created[1]?.options).toEqual({ confirmation: "manual" });
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[0]?.destroy.mock.invocationCallOrder[0]).toBeLessThan(
      fake.sessions[0]?.create.mock.invocationCallOrder[1] ?? 0,
    );
    expect(created[0]?.update).not.toHaveBeenCalled();
    expect(created[1]?.update).not.toHaveBeenCalled();
  });

  it("passes ready, click, cancel and approve to the props, approve's confirm untouched", async () => {
    const fake = createFakeOp();
    const onReady = vi.fn();
    const onClick = vi.fn();
    const onCancel = vi.fn();
    const onApprove = vi.fn<(event: ExpressCheckoutApproveEvent) => void>();
    render(
      frame(
        fake,
        <ExpressCheckoutElement
          options={{ confirmation: "manual" }}
          onReady={onReady}
          onClick={onClick}
          onCancel={onCancel}
          onApprove={onApprove}
        />,
      ),
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    const approve = approveEvent();
    act(() => {
      element?.emit("ready", { wallets: ["google_pay"] });
      element?.emit("click", { wallet: "google_pay" });
      element?.emit("cancel", { wallet: "google_pay", reason: "expired" });
      element?.emit("approve", approve);
    });
    expect(onReady).toHaveBeenCalledWith({ wallets: ["google_pay"] });
    expect(onClick).toHaveBeenCalledWith({ wallet: "google_pay" });
    expect(onCancel).toHaveBeenCalledWith({ wallet: "google_pay", reason: "expired" });
    expect(onApprove).toHaveBeenCalledWith(approve);
    expect(onApprove.mock.calls[0]?.[0]).toBe(approve);
  });

  it("calls the latest handler without resubscribing, and a handler added later", async () => {
    const fake = createFakeOp();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(frame(fake, <ExpressCheckoutElement onClick={first} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(frame(fake, <ExpressCheckoutElement onClick={second} />));
    act(() => {
      element?.emit("click", { wallet: "paypal" });
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(element?.unsubscribe).not.toHaveBeenCalled();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("subscribes before it mounts, and unsubscribes every listener before destroying", async () => {
    const fake = createFakeOp();
    const onReady = vi.fn();
    const { unmount } = render(frame(fake, <ExpressCheckoutElement onReady={onReady} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(element?.unsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(element?.unsubscribe).toHaveBeenCalledTimes(5);
    expect(element?.destroy).toHaveBeenCalledTimes(1);
    expect(element?.unsubscribe.mock.invocationCallOrder[4]).toBeLessThan(
      element?.destroy.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("gives the handle through an object ref, then null, and delivers a ref.on listener added after mount alongside the prop", async () => {
    const fake = createFakeOp();
    const ref = createRef<ExpressCheckoutHandle>();
    const onApprove = vi.fn();
    const { unmount } = render(
      frame(fake, <ExpressCheckoutElement ref={ref} onApprove={onApprove} />),
    );
    await flush();
    expect(ref.current).toBe(fake.sessions[0]?.created[0]?.handle);
    const listener = vi.fn();
    const off = ref.current?.on("approve", listener);
    const event = approveEvent();
    act(() => {
      fake.sessions[0]?.created[0]?.emit("approve", event);
    });
    expect(listener).toHaveBeenCalledWith(event);
    expect(onApprove).toHaveBeenCalledWith(event);
    off?.();
    act(() => {
      fake.sessions[0]?.created[0]?.emit("approve", event);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unmount();
    expect(ref.current).toBeNull();
  });

  it("gives the handle to a callback ref", async () => {
    const fake = createFakeOp();
    const ref = vi.fn();
    render(frame(fake, <ExpressCheckoutElement ref={ref} />));
    await flush();
    expect(ref).toHaveBeenCalledWith(fake.sessions[0]?.created[0]?.handle);
  });

  it("under StrictMode ends with exactly one live element, and its events reach the props", async () => {
    const fake = createFakeOp();
    const onClick = vi.fn();
    render(
      <StrictMode>
        <Tree fake={fake}>
          <ExpressCheckoutElement onClick={onClick} />
        </Tree>
      </StrictMode>,
    );
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    const live = created.filter((element) => element.destroy.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    act(() => {
      for (const element of created) element.emit("click", { wallet: "apple_pay" });
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("sends a second express element's element_conflict to the error boundary", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = createFakeOp();
    render(
      <Boundary>
        <Tree fake={fake}>
          <ExpressCheckoutElement />
          <ExpressCheckoutElement />
        </Tree>
      </Boundary>,
    );
    await flush();
    expect(screen.getByTestId("caught").textContent).toContain("conflicting element");
    error.mockRestore();
  });

  it("outside a PaymentSessionProvider is a plain Error", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<ExpressCheckoutElement />)).toThrow(/PaymentSessionProvider/);
    error.mockRestore();
  });

  it("lives next to a PaymentElement and next to a Card, in either order", async () => {
    const fake = createFakeOp();
    render(
      frame(
        fake,
        <>
          <ExpressCheckoutElement />
          <PaymentElement />
        </>,
      ),
    );
    await flush();
    expect(fake.sessions[0]?.created.map((element) => element.type)).toEqual([
      "expressCheckout",
      "payment",
    ]);
    const second = createFakeOp();
    render(
      frame(
        second,
        <>
          <Card />
          <ExpressCheckoutElement />
        </>,
      ),
    );
    await flush();
    expect(second.sessions[0]?.created.map((element) => element.type)).toEqual([
      "card",
      "expressCheckout",
    ]);
  });

  it("keeps each element's events apart when express and payment elements coexist", async () => {
    const fake = createFakeOp();
    const onClick = vi.fn();
    const onWalletClick = vi.fn();
    render(
      frame(
        fake,
        <>
          <ExpressCheckoutElement onClick={onClick} />
          <PaymentElement onWalletClick={onWalletClick} />
        </>,
      ),
    );
    await flush();
    const [express, payment] = fake.sessions[0]?.created ?? [];
    act(() => {
      payment?.emit("click", { wallet: "paypal" });
    });
    expect(onWalletClick).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    act(() => {
      express?.emit("click", { wallet: "apple_pay" });
    });
    expect(onClick).toHaveBeenCalledWith({ wallet: "apple_pay" });
    expect(onWalletClick).toHaveBeenCalledTimes(1);
  });
});

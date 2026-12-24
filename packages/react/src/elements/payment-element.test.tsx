// @vitest-environment jsdom
import type {
  WalletApproveEvent,
  PaymentElement as PaymentElementHandle,
  PaymentElementChangeEvent,
  PaymentElementOptions,
  PaymentMethodType,
} from "@openpurchase/js";
import { act, render, screen } from "@testing-library/react";
import { Component, StrictMode, createRef, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { AddressElement } from "./address-element.js";
import { OpProvider } from "../providers/op-provider.js";
import { PaymentElement } from "./payment-element.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp, type FakeOp } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";

function Tree({ fake, children }: { fake: FakeOp; children: ReactNode }) {
  return (
    <OpProvider op={fake.op}>
      <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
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

describe("PaymentElement", () => {
  it("reserves 240 px until ready, or the given height, and has no iframe", () => {
    const fake = createFakeOp();
    const { container, rerender } = render(frame(fake, <PaymentElement />));
    const div = container.querySelector<HTMLElement>('[data-op-element="payment"]');
    expect(div?.style.minHeight).toBe("240px");
    expect(div?.childElementCount).toBe(0);
    rerender(frame(fake, <PaymentElement fallbackHeight={300} />));
    expect(div?.style.minHeight).toBe("300px");
  });

  it("creates the payment element with its options, mounts it and drops the height once ready", async () => {
    const fake = createFakeOp();
    const options: PaymentElementOptions = { layout: "accordion", exclude: ["klarna"] };
    const { container } = render(frame(fake, <PaymentElement options={options} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(element?.type).toBe("payment");
    expect(element?.options).toEqual(options);
    const div = container.querySelector<HTMLElement>('[data-op-element="payment"]');
    expect(element?.mount).toHaveBeenCalledWith(div);
    act(() => {
      element?.emit("ready");
    });
    expect(div?.style.minHeight).toBe("");
  });

  it("applies every option but layout with update(), without recreating", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <PaymentElement options={{ layout: "tabs" }} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(
      frame(
        fake,
        <PaymentElement
          options={{
            layout: "tabs",
            readOnly: true,
            order: ["ideal", "card"],
            include: ["ideal", "card"],
            exclude: ["klarna"],
            savedPaymentMethods: "hide",
            saveConsent: "hidden",
            terms: "merchant-displayed",
            defaultValues: { email: "a" },
          }}
        />,
      ),
    );
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update).toHaveBeenCalledWith({
      readOnly: true,
      order: ["ideal", "card"],
      include: ["ideal", "card"],
      exclude: ["klarna"],
      savedPaymentMethods: "hide",
      saveConsent: "hidden",
      terms: "merchant-displayed",
      defaultValues: { email: "a" },
    });
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("sends nothing for arrays equal by content and sends only the changed key otherwise", async () => {
    const fake = createFakeOp();
    const options = (order: readonly PaymentMethodType[]): PaymentElementOptions => ({
      order,
      readOnly: false,
    });
    const { rerender } = render(frame(fake, <PaymentElement options={options(["card"])} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(frame(fake, <PaymentElement options={options(["card"])} />));
    expect(element?.update).not.toHaveBeenCalled();
    rerender(frame(fake, <PaymentElement options={options(["ideal"])} />));
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update).toHaveBeenCalledWith({ order: ["ideal"] });
  });

  it("sends undefined for a removed option", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <PaymentElement options={{ readOnly: true }} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(frame(fake, <PaymentElement />));
    expect(element?.update).toHaveBeenCalledWith({ readOnly: undefined });
  });

  it("recreates the element on a layout change, destroying the old one first and never sending layout", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <PaymentElement options={{ layout: "tabs" }} />));
    await flush();
    rerender(frame(fake, <PaymentElement options={{ layout: "list" }} />));
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    expect(created[1]?.options).toEqual({ layout: "list" });
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[0]?.destroy.mock.invocationCallOrder[0]).toBeLessThan(
      fake.sessions[0]?.create.mock.invocationCallOrder[1] ?? 0,
    );
    expect(created[0]?.update).not.toHaveBeenCalled();
    expect(created[1]?.update).not.toHaveBeenCalled();
  });

  it("recreates on a wallets.confirmation change, and applies the other wallets options live", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      frame(fake, <PaymentElement options={{ wallets: { confirmation: "auto" } }} />),
    );
    await flush();
    rerender(frame(fake, <PaymentElement />));
    await flush();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
    rerender(frame(fake, <PaymentElement options={{ wallets: { confirmation: "manual" } }} />));
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[1]?.options).toEqual({ wallets: { confirmation: "manual" } });
    expect(created[1]?.update).not.toHaveBeenCalled();
    rerender(
      frame(
        fake,
        <PaymentElement
          options={{
            wallets: {
              confirmation: "manual",
              wallets: { apple_pay: "show" },
              buttons: { height: 48 },
              collect: { email: true },
            },
          }}
        />,
      ),
    );
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(2);
    expect(created[1]?.update).toHaveBeenCalledTimes(1);
    expect(created[1]?.update).toHaveBeenCalledWith({
      wallets: {
        wallets: { apple_pay: "show" },
        buttons: { height: 48 },
        collect: { email: true },
      },
    });
  });

  it("resets a wallets key removed from the options, and leaves the others", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      frame(
        fake,
        <PaymentElement options={{ wallets: { order: ["paypal"], buttons: { height: 48 } } }} />,
      ),
    );
    await flush();
    rerender(frame(fake, <PaymentElement options={{ wallets: { buttons: { height: 48 } } }} />));
    const update = fake.sessions[0]?.created[0]?.update;
    expect(update).toHaveBeenCalledTimes(1);
    expect(Object.entries(update?.mock.calls[0]?.[0] ?? {})).toEqual([
      [
        "wallets",
        { wallets: undefined, order: undefined, buttons: { height: 48 }, collect: undefined },
      ],
    ]);
  });

  it("delivers walletapprove to a listener added through the ref after mount", async () => {
    const fake = createFakeOp();
    const ref = createRef<PaymentElementHandle>();
    render(
      frame(fake, <PaymentElement ref={ref} options={{ wallets: { confirmation: "manual" } }} />),
    );
    await flush();
    const listener = vi.fn();
    const off = ref.current?.on("walletapprove", listener);
    const event = {
      wallet: "google_pay" as const,
      requested: { email: false, billingAddress: false, shippingAddress: false },
      confirm: vi.fn(),
    };
    act(() => {
      fake.sessions[0]?.created[0]?.emit("walletapprove", event);
    });
    expect(listener).toHaveBeenCalledWith(event);
    off?.();
    act(() => {
      fake.sessions[0]?.created[0]?.emit("walletapprove", event);
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("passes the wallet events to the four props, not to onReady or onChange", async () => {
    const fake = createFakeOp();
    const onReady = vi.fn();
    const onChange = vi.fn();
    const onWalletsReady = vi.fn();
    const onWalletClick = vi.fn();
    const onWalletCancel = vi.fn();
    const onWalletApprove = vi.fn<(event: WalletApproveEvent) => void>();
    render(
      frame(
        fake,
        <PaymentElement
          options={{ wallets: { confirmation: "manual" } }}
          onReady={onReady}
          onChange={onChange}
          onWalletsReady={onWalletsReady}
          onWalletClick={onWalletClick}
          onWalletCancel={onWalletCancel}
          onWalletApprove={onWalletApprove}
        />,
      ),
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    const approve = {
      wallet: "apple_pay" as const,
      requested: { email: false, billingAddress: false, shippingAddress: false },
      confirm: vi.fn(),
    };
    act(() => {
      element?.emit("walletsready", { wallets: ["apple_pay"] });
      element?.emit("walletclick", { wallet: "apple_pay" });
      element?.emit("walletcancel", { wallet: "apple_pay" });
      element?.emit("walletapprove", approve);
    });
    expect(onWalletsReady).toHaveBeenCalledWith({ wallets: ["apple_pay"] });
    expect(onWalletClick).toHaveBeenCalledWith({ wallet: "apple_pay" });
    expect(onWalletCancel).toHaveBeenCalledWith({ wallet: "apple_pay" });
    expect(onWalletApprove.mock.calls[0]?.[0]).toBe(approve);
    expect(onReady).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reads the latest wallet handler, and a recreate on wallets.confirmation is subscribed before it mounts", async () => {
    const fake = createFakeOp();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      frame(
        fake,
        <PaymentElement options={{ wallets: { confirmation: "auto" } }} onWalletClick={first} />,
      ),
    );
    await flush();
    rerender(
      frame(
        fake,
        <PaymentElement options={{ wallets: { confirmation: "auto" } }} onWalletClick={second} />,
      ),
    );
    act(() => {
      fake.sessions[0]?.created[0]?.emit("walletclick", { wallet: "paypal" });
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    rerender(
      frame(
        fake,
        <PaymentElement options={{ wallets: { confirmation: "manual" } }} onWalletClick={second} />,
      ),
    );
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    act(() => {
      created[1]?.emit("walletclick", { wallet: "google_pay" });
    });
    expect(second).toHaveBeenLastCalledWith({ wallet: "google_pay" });
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("treats an absent layout as tabs: it never recreates, and a real layout change does once", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <PaymentElement />));
    await flush();
    rerender(frame(fake, <PaymentElement />));
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
    rerender(frame(fake, <PaymentElement options={{ layout: "tabs" }} />));
    await flush();
    rerender(frame(fake, <PaymentElement options={{ layout: "tabs", readOnly: true }} />));
    await flush();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
    rerender(frame(fake, <PaymentElement options={{ layout: "list" }} />));
    await flush();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(2);
  });

  it("recreates on a rapid layout change before ready, with one live element at the end", async () => {
    const fake = createFakeOp();
    const { rerender } = render(frame(fake, <PaymentElement options={{ layout: "tabs" }} />));
    rerender(frame(fake, <PaymentElement options={{ layout: "accordion" }} />));
    rerender(frame(fake, <PaymentElement options={{ layout: "list" }} />));
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created.filter((element) => element.destroy.mock.calls.length === 0)).toHaveLength(1);
    expect(created.at(-1)?.options).toEqual({ layout: "list" });
  });

  it("does not leave a stale ready of the old layout on the new element's placeholder", async () => {
    const fake = createFakeOp();
    const { container, rerender } = render(
      frame(fake, <PaymentElement options={{ layout: "tabs" }} />),
    );
    await flush();
    act(() => {
      fake.sessions[0]?.created[0]?.emit("ready");
    });
    rerender(frame(fake, <PaymentElement options={{ layout: "list" }} />));
    await flush();
    const div = container.querySelector<HTMLElement>('[data-op-element="payment"]');
    expect(div?.style.minHeight).toBe("240px");
  });

  it("forwards the change event to the latest callback, unchanged", async () => {
    const fake = createFakeOp();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(frame(fake, <PaymentElement onChange={first} />));
    await flush();
    rerender(frame(fake, <PaymentElement onChange={second} />));
    const event = {
      complete: true,
      empty: false,
      selected: { type: "card" },
      saveRequested: false,
    } satisfies PaymentElementChangeEvent;
    act(() => {
      fake.sessions[0]?.created[0]?.emit("change", event);
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(event);
  });

  it("gives the handle to a ref: focus, blur and clear reach the element", async () => {
    const fake = createFakeOp();
    const ref = createRef<PaymentElementHandle>();
    const { unmount } = render(frame(fake, <PaymentElement ref={ref} />));
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(ref.current).toBe(element?.handle);
    ref.current?.focus();
    ref.current?.blur();
    ref.current?.clear();
    ref.current?.collapse();
    expect(element?.focus).toHaveBeenCalledTimes(1);
    expect(element?.blur).toHaveBeenCalledTimes(1);
    expect(element?.clear).toHaveBeenCalledTimes(1);
    unmount();
    expect(ref.current).toBeNull();
  });

  it("ends with one live element under StrictMode and does not conflict with itself", async () => {
    const fake = createFakeOp();
    const { unmount } = render(<StrictMode>{frame(fake, <PaymentElement />)}</StrictMode>);
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    const live = created.filter((element) => element.destroy.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    unmount();
    expect(live[0]?.destroy).toHaveBeenCalledTimes(1);
  });

  it("lives next to an address element: both created, elements destroyed before the session", async () => {
    const fake = createFakeOp();
    const { unmount } = render(
      <StrictMode>
        {frame(
          fake,
          <>
            <AddressElement options={{ mode: "billing" }} />
            <PaymentElement />
          </>,
        )}
      </StrictMode>,
    );
    await flush();
    const session = fake.sessions[0];
    const live = (session?.created ?? []).filter(
      (element) => element.destroy.mock.calls.length === 0,
    );
    expect(live.map((element) => element.type).sort()).toEqual(["address", "payment"]);
    unmount();
    await flush();
    const sessionDestroy = session?.destroy.mock.invocationCallOrder[0] ?? 0;
    for (const element of live) {
      expect(element.destroy).toHaveBeenCalledTimes(1);
      expect(element.destroy.mock.invocationCallOrder[0]).toBeLessThan(sessionDestroy);
    }
  });

  it("mounts after create and creates the address element before the payment element", async () => {
    const fake = createFakeOp();
    render(
      frame(
        fake,
        <>
          <AddressElement options={{ mode: "billing" }} />
          <PaymentElement />
        </>,
      ),
    );
    await flush();
    const [address, payment] = fake.sessions[0]?.created ?? [];
    expect(address?.type).toBe("address");
    expect(payment?.type).toBe("payment");
    const created = fake.sessions[0]?.create.mock.invocationCallOrder ?? [];
    expect(created[0]).toBeLessThan(address?.mount.mock.invocationCallOrder[0] ?? 0);
    expect(created[1]).toBeLessThan(payment?.mount.mock.invocationCallOrder[0] ?? 0);
  });

  it("sends element_conflict for a second payment element to the nearest error boundary", async () => {
    const fake = createFakeOp();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <Boundary>
        {frame(
          fake,
          <>
            <PaymentElement />
            <PaymentElement />
          </>,
        )}
      </Boundary>,
    );
    await flush();
    expect(screen.getByTestId("caught").textContent).toMatch(/conflicting element/);
    spy.mockRestore();
  });
});

// @vitest-environment jsdom
import type { AddressElementChangeEvent, AddressElementOptions } from "@openpurchase/js";
import { act, render } from "@testing-library/react";
import { StrictMode, createRef, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { AddressElement } from "./address-element.js";
import { OpProvider } from "../providers/op-provider.js";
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

const BILLING: AddressElementOptions = { mode: "billing" };

describe("AddressElement", () => {
  it("reserves 220 px until ready, or the given height, and has no iframe", () => {
    const fake = createFakeOp();
    const { container, rerender } = render(
      <Tree fake={fake}>
        <AddressElement options={BILLING} />
      </Tree>,
    );
    const div = container.querySelector<HTMLElement>('[data-op-element="address"]');
    expect(div?.style.minHeight).toBe("220px");
    expect(div?.childElementCount).toBe(0);
    rerender(
      <Tree fake={fake}>
        <AddressElement options={BILLING} fallbackHeight={300} />
      </Tree>,
    );
    expect(div?.style.minHeight).toBe("300px");
  });

  it("creates the address element with its options, mounts it and drops the height once ready", async () => {
    const fake = createFakeOp();
    const { container } = render(
      <Tree fake={fake}>
        <AddressElement
          options={{ mode: "billing", defaultValues: { "billing.address.city": "x" } }}
        />
      </Tree>,
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(element?.type).toBe("address");
    expect(element?.options).toEqual({
      mode: "billing",
      defaultValues: { "billing.address.city": "x" },
    });
    const div = container.querySelector<HTMLElement>('[data-op-element="address"]');
    expect(element?.mount).toHaveBeenCalledWith(div);
    act(() => {
      element?.emit("ready");
    });
    expect(div?.style.minHeight).toBe("");
  });

  it("applies disabled with update() and no recreation", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>
        <AddressElement options={BILLING} />
      </Tree>,
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(
      <Tree fake={fake}>
        <AddressElement options={{ mode: "billing", disabled: true }} />
      </Tree>,
    );
    expect(element?.update).toHaveBeenCalledWith({ disabled: true });
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("calls update for changed defaultValues only, comparing by content", async () => {
    const fake = createFakeOp();
    const defaults = (city: string): AddressElementOptions => ({
      mode: "billing",
      defaultValues: { "billing.address.city": city },
    });
    const { rerender } = render(
      <Tree fake={fake}>
        <AddressElement options={defaults("a")} />
      </Tree>,
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(
      <Tree fake={fake}>
        <AddressElement options={defaults("a")} />
      </Tree>,
    );
    expect(element?.update).not.toHaveBeenCalled();
    rerender(
      <Tree fake={fake}>
        <AddressElement options={defaults("b")} />
      </Tree>,
    );
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update).toHaveBeenCalledWith({
      defaultValues: { "billing.address.city": "b" },
    });
  });

  it("forwards the change event to the latest callback", async () => {
    const fake = createFakeOp();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <Tree fake={fake}>
        <AddressElement options={BILLING} onChange={first} />
      </Tree>,
    );
    await flush();
    rerender(
      <Tree fake={fake}>
        <AddressElement options={BILLING} onChange={second} />
      </Tree>,
    );
    const event = {
      complete: false,
      empty: false,
      error: { code: "field_required", field: "billing.address.city", message: "Required" },
    } satisfies AddressElementChangeEvent;
    act(() => {
      fake.sessions[0]?.created[0]?.emit("change", event);
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(event);
  });

  it("assigns the handle to a ref, and ends with one live element under StrictMode", async () => {
    const fake = createFakeOp();
    const ref = createRef<never>();
    const { unmount } = render(
      <StrictMode>
        <Tree fake={fake}>
          <AddressElement options={BILLING} ref={ref} />
        </Tree>
      </StrictMode>,
    );
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    const live = created.filter((element) => element.destroy.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    expect(ref.current).toBe(live[0]?.handle);
    unmount();
    expect(ref.current).toBeNull();
    expect(live[0]?.destroy).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment jsdom
import type { CardFieldChangeEvent, CardFieldElement } from "@openpurchase/js";
import { act, render, screen } from "@testing-library/react";
import { Component, StrictMode, createRef, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { Card } from "./card.js";
import { CardCvc } from "./card-cvc.js";
import { CardExpiry } from "./card-expiry.js";
import { CardNumber } from "./card-number.js";
import { CardholderName } from "./cardholder-name.js";
import { OpProvider } from "../providers/op-provider.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp, type FakeOp } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";

interface Props {
  readonly options?: {
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly brand?: "visa" | "mastercard";
  };
  readonly onReady?: () => void;
  readonly onChange?: (event: CardFieldChangeEvent) => void;
  readonly ref?: React.Ref<CardFieldElement>;
  readonly className?: string;
  readonly fallbackHeight?: number;
}

const cases: readonly {
  name: string;
  renderElement: (props: Props) => ReactElement;
  type: string;
}[] = [
  { name: "Card", renderElement: (props) => <Card {...props} />, type: "card" },
  { name: "CardNumber", renderElement: (props) => <CardNumber {...props} />, type: "cardNumber" },
  { name: "CardExpiry", renderElement: (props) => <CardExpiry {...props} />, type: "cardExpiry" },
  { name: "CardCvc", renderElement: (props) => <CardCvc {...props} />, type: "cardCvc" },
  {
    name: "CardholderName",
    renderElement: (props) => <CardholderName {...props} />,
    type: "cardholderName",
  },
];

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

describe.each(cases)("$name", ({ renderElement, type }) => {
  it("renders a placeholder div with min-height and no iframe on the first render", () => {
    const fake = createFakeOp();
    const { container } = render(
      <Tree fake={fake}>{renderElement({ fallbackHeight: 44, className: "field" })}</Tree>,
    );
    const div = container.querySelector(`[data-op-element="${type}"]`);
    expect(div).toBeInstanceOf(HTMLDivElement);
    if (!(div instanceof HTMLDivElement)) throw new Error("no placeholder");
    expect(div.style.minHeight).toBe("44px");
    expect(div.className).toBe("field");
    expect(div.childElementCount).toBe(0);
  });

  it("creates nothing until the session is ready, then creates with exact options and mounts the div", async () => {
    const fake = createFakeOp();
    const { container } = render(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "x" } })}</Tree>,
    );
    expect(fake.sessions).toHaveLength(0);
    await flush();
    const session = fake.sessions[0];
    expect(session?.create).toHaveBeenCalledTimes(1);
    expect(session?.created[0]?.type).toBe(type);
    expect(session?.created[0]?.options).toEqual({ placeholder: "x" });
    expect(session?.created[0]?.mount).toHaveBeenCalledWith(
      container.querySelector(`[data-op-element="${type}"]`),
    );
  });

  it("applies a changed option with update() and no recreation", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>,
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(element?.update).not.toHaveBeenCalled();
    rerender(<Tree fake={fake}>{renderElement({ options: { placeholder: "b" } })}</Tree>);
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update).toHaveBeenCalledWith({ placeholder: "b" });
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
    expect(element?.destroy).not.toHaveBeenCalled();
  });

  it("sends a removed key as undefined, and nothing for equal options in a new object", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "a", disabled: true } })}</Tree>,
    );
    await flush();
    const element = fake.sessions[0]?.created[0];
    rerender(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "a", disabled: true } })}</Tree>,
    );
    expect(element?.update).not.toHaveBeenCalled();
    rerender(<Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>);
    expect(element?.update).toHaveBeenCalledTimes(1);
    expect(element?.update.mock.calls[0]?.[0]).toStrictEqual({ disabled: undefined });
    rerender(<Tree fake={fake}>{renderElement({})}</Tree>);
    expect(element?.update).toHaveBeenCalledTimes(2);
    expect(element?.update.mock.calls[1]?.[0]).toStrictEqual({ placeholder: undefined });
  });

  it("does not call update on the render that created the element, also under StrictMode", async () => {
    const fake = createFakeOp();
    render(
      <StrictMode>
        <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>
      </StrictMode>,
    );
    await flush();
    for (const element of fake.sessions[0]?.created ?? []) {
      expect(element.update).not.toHaveBeenCalled();
    }
  });

  it("sends an update made after a StrictMode recreation to the live element only", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <StrictMode>
        <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>
      </StrictMode>,
    );
    await flush();
    rerender(
      <StrictMode>
        <Tree fake={fake}>{renderElement({ options: { placeholder: "b" } })}</Tree>
      </StrictMode>,
    );
    const created = fake.sessions[0]?.created ?? [];
    const live = created.at(-1);
    expect(live?.update).toHaveBeenCalledWith({ placeholder: "b" });
    for (const element of created.slice(0, -1)) expect(element.update).not.toHaveBeenCalled();
  });

  it("sends an error thrown by update() to the error boundary", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = createFakeOp((session) => {
      const create = session.create.getMockImplementation();
      session.create.mockImplementation((...args) => {
        const handle = create?.(...args);
        if (handle === undefined) throw new Error("the fake session has no create");
        const element = session.created.at(-1);
        element?.update.mockImplementation(() => {
          throw new Error("update refused");
        });
        return handle;
      });
    });
    const { rerender } = render(
      <Boundary>
        <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>
      </Boundary>,
    );
    await flush();
    rerender(
      <Boundary>
        <Tree fake={fake}>{renderElement({ options: { placeholder: "b" } })}</Tree>
      </Boundary>,
    );
    await flush();
    expect(screen.getByTestId("caught").textContent).toBe("update refused");
    error.mockRestore();
  });

  it("leaves the elements alone once the session ended by itself", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>,
    );
    await flush();
    const session = fake.sessions[0];
    act(() => {
      session?.setState("destroyed");
    });
    rerender(<Tree fake={fake}>{renderElement({ options: { placeholder: "b" } })}</Tree>);
    expect(session?.created[0]?.update).not.toHaveBeenCalled();
  });

  it("passes ready and change to the latest callbacks without resubscribing", async () => {
    const fake = createFakeOp();
    const first = vi.fn();
    const second = vi.fn();
    const onReady = vi.fn();
    const { rerender } = render(
      <Tree fake={fake}>{renderElement({ onChange: first, onReady })}</Tree>,
    );
    await flush();
    rerender(<Tree fake={fake}>{renderElement({ onChange: second, onReady })}</Tree>);
    const element = fake.sessions[0]?.created[0];
    const event = { complete: true, empty: false } satisfies CardFieldChangeEvent;
    act(() => {
      element?.emit("ready");
      element?.emit("change", event);
    });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(event);
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("assigns the element to an object ref and clears it on unmount; destroys after unsubscribing", async () => {
    const fake = createFakeOp();
    const ref = createRef<CardFieldElement>();
    const { unmount } = render(<Tree fake={fake}>{renderElement({ ref })}</Tree>);
    await flush();
    const element = fake.sessions[0]?.created[0];
    expect(ref.current).toBe(element?.handle);
    unmount();
    expect(ref.current).toBeNull();
    expect(element?.unsubscribe).toHaveBeenCalled();
    expect(element?.destroy).toHaveBeenCalledTimes(1);
  });

  it("supports a callback ref", async () => {
    const fake = createFakeOp();
    const calls: unknown[] = [];
    const { unmount } = render(
      <Tree fake={fake}>
        {renderElement({
          ref: (value) => {
            calls.push(value);
          },
        })}
      </Tree>,
    );
    await flush();
    expect(calls.at(-1)).toBe(fake.sessions[0]?.created[0]?.handle);
    unmount();
    expect(calls.at(-1)).toBeNull();
  });

  it("does not recreate when options change", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>{renderElement({ options: { placeholder: "a" } })}</Tree>,
    );
    await flush();
    rerender(<Tree fake={fake}>{renderElement({ options: { placeholder: "b" } })}</Tree>);
    await flush();
    expect(fake.sessions[0]?.create).toHaveBeenCalledTimes(1);
  });

  it("under StrictMode ends with exactly one live element", async () => {
    const fake = createFakeOp();
    render(
      <StrictMode>
        <Tree fake={fake}>{renderElement({})}</Tree>
      </StrictMode>,
    );
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    const live = created.filter((element) => element.destroy.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    expect(created.length - live.length).toBe(created.length - 1);
  });

  it("sends an integration error from create to the nearest error boundary", async () => {
    const fake = createFakeOp((session) => {
      session.create.mockImplementation(() => {
        throw new Error("element_conflict");
      });
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <Boundary>
        <Tree fake={fake}>{renderElement({})}</Tree>
      </Boundary>,
    );
    await flush();
    expect(screen.getByTestId("caught").textContent).toBe("element_conflict");
    error.mockRestore();
  });

  it("destroys the element and rethrows when mount fails", async () => {
    const fake = createFakeOp((session) => {
      session.mountError = new Error("mount_target_not_found");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <Boundary>
        <Tree fake={fake}>{renderElement({})}</Tree>
      </Boundary>,
    );
    await flush();
    expect(screen.getByTestId("caught").textContent).toBe("mount_target_not_found");
    const failing = fake.sessions[0]?.created[0];
    expect(failing?.destroy).toHaveBeenCalledTimes(1);
    expect(failing?.unsubscribe).toHaveBeenCalled();
    error.mockRestore();
  });

  it("throws a plain Error outside PaymentSessionProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(renderElement({}))).toThrow(
      "Card elements must be used inside <PaymentSessionProvider>.",
    );
    error.mockRestore();
  });
});

describe("CardCvc brand", () => {
  it("recreates the element when the brand changes, destroying the old one first", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>
        <CardCvc options={{ brand: "visa" }} />
      </Tree>,
    );
    await flush();
    rerender(
      <Tree fake={fake}>
        <CardCvc options={{ brand: "amex" }} />
      </Tree>,
    );
    await flush();
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[1]?.options).toEqual({ brand: "amex" });
  });
});

describe("element lifecycle against the session", () => {
  it("destroys elements before the session on unmount and credential change", async () => {
    const fake = createFakeOp();
    const order: string[] = [];
    const { rerender } = render(
      <Tree fake={fake}>
        <Card />
      </Tree>,
    );
    await flush();
    const session = fake.sessions[0];
    session?.created[0]?.destroy.mockImplementation(() => order.push("element"));
    session?.destroy.mockImplementation(() => order.push("session"));
    rerender(
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_b" }}>
          <Card />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    await flush();
    expect(order).toEqual(["element", "session"]);
  });
});

describe("CardCvc brand", () => {
  it("recreates the element when the brand changes and does not call update", async () => {
    const fake = createFakeOp();
    const { rerender } = render(
      <Tree fake={fake}>
        <CardCvc options={{ brand: "visa" }} />
      </Tree>,
    );
    await flush();
    rerender(
      <Tree fake={fake}>
        <CardCvc options={{ brand: "mastercard" }} />
      </Tree>,
    );
    const created = fake.sessions[0]?.created ?? [];
    expect(created).toHaveLength(2);
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(created[1]?.options).toEqual({ brand: "mastercard" });
    expect(created[0]?.update).not.toHaveBeenCalled();
    expect(created[1]?.update).not.toHaveBeenCalled();
  });
});

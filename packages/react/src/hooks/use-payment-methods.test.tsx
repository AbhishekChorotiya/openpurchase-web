// @vitest-environment jsdom
import type { AvailablePaymentMethod, SavedPaymentMethod } from "@openpurchase/js";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { OpProvider } from "../providers/op-provider.js";
import { PaymentSessionProvider } from "../providers/payment-session-provider.js";
import { createFakeOp, CARD_METHOD } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";
import { usePaymentMethods } from "./use-payment-methods.js";

const saved: readonly SavedPaymentMethod[] = [
  { id: "pm_1", type: "card", isDefault: false, requiresCvc: false },
];

describe("usePaymentMethods", () => {
  it("is empty before the session is ready, then follows the session", async () => {
    const fake = createFakeOp();
    let renders = 0;
    const seen: { paymentMethods: readonly AvailablePaymentMethod[]; count: number }[] = [];
    function Probe() {
      renders += 1;
      const { paymentMethods, savedPaymentMethods } = usePaymentMethods();
      seen.push({ paymentMethods, count: savedPaymentMethods.length });
      return (
        <p data-testid="probe">
          {paymentMethods.length}:{savedPaymentMethods.length}
        </p>
      );
    }
    render(
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("0:0");
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("1:0");

    // A stable snapshot: unrelated re-renders do not change the references.
    const rendersBefore = renders;
    await flush();
    expect(renders).toBe(rendersBefore);

    act(() => {
      fake.sessions[0]?.setMethods({ paymentMethods: [CARD_METHOD], savedPaymentMethods: saved });
    });
    expect(screen.getByTestId("probe").textContent).toBe("1:1");
    expect(renders).toBeLessThan(rendersBefore + 3);
    expect(seen.at(-1)?.paymentMethods).toEqual([CARD_METHOD]);
  });

  it("removes its paymentmethodschange listener on unmount", async () => {
    const fake = createFakeOp();
    function Probe() {
      usePaymentMethods();
      return null;
    }
    const { unmount } = render(
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Probe />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    await flush();
    const session = fake.sessions[0];
    unmount();
    expect(session?.unsubscribeMethods).toHaveBeenCalledTimes(1);
  });

  it("throws a plain Error outside PaymentSessionProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Probe() {
      usePaymentMethods();
      return null;
    }
    expect(() => render(<Probe />)).toThrow(
      "usePaymentMethods must be used inside <PaymentSessionProvider>.",
    );
    error.mockRestore();
  });
});

describe("session.confirm in documented usage", () => {
  it("is the core function itself and a flow_in_progress rejection reaches the caller, not the process", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const fake = createFakeOp((session) => {
      session.confirm.mockRejectedValue(
        Object.assign(new Error("flow_in_progress"), { code: "flow_in_progress" }),
      );
    });
    const caught: unknown[] = [];
    const { usePaymentSession } = await import("../providers/use-payment-session.js");
    function Pay() {
      const { session } = usePaymentSession();
      return (
        <button
          type="button"
          onClick={() => {
            session
              ?.confirm({ returnUrl: "https://merchant.example/return" })
              .catch((error: unknown) => {
                caught.push(error);
              });
          }}
        >
          pay
        </button>
      );
    }
    render(
      <OpProvider op={fake.op}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Pay />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    await flush();
    act(() => {
      screen.getByRole("button").click();
    });
    await flush();
    expect(fake.sessions[0]?.confirm).toHaveBeenCalledWith({
      returnUrl: "https://merchant.example/return",
    });
    expect(caught).toHaveLength(1);
    expect(unhandled).not.toHaveBeenCalled();
    process.off("unhandledRejection", unhandled);
  });
});

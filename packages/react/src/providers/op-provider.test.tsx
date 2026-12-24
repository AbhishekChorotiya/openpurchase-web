// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { OpProvider } from "./op-provider.js";
import { createFakeOp } from "../fake-op.fixtures.js";
import { flush } from "../wait.fixtures.js";
import { useOpenPurchase } from "./use-open-purchase.js";

function Probe() {
  const { state, op, error } = useOpenPurchase();
  return (
    <p data-testid="probe">
      {state}:{op ? "op" : "none"}:{error instanceof Error ? error.message : ""}
    </p>
  );
}

describe("OpProvider", () => {
  it("renders loading first, then ready for a promise", async () => {
    const { op } = createFakeOp();
    render(
      <OpProvider op={Promise.resolve(op)}>
        <Probe />
      </OpProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("loading:none:");
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("ready:op:");
  });

  it("starts as loading even when given a ready instance, so hydration matches the server", async () => {
    const { op } = createFakeOp();
    const seen: string[] = [];
    function Spy() {
      seen.push(useOpenPurchase().state);
      return null;
    }
    render(
      <OpProvider op={op}>
        <Spy />
      </OpProvider>,
    );
    expect(seen[0]).toBe("loading");
    await flush();
    expect(seen.at(-1)).toBe("ready");
  });

  it("resolves null to unavailable", async () => {
    render(
      <OpProvider op={Promise.resolve(null)}>
        <Probe />
      </OpProvider>,
    );
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("unavailable:none:");
  });

  it("maps a rejection to error and exposes the error", async () => {
    render(
      <OpProvider op={Promise.reject(new Error("load failed"))}>
        <Probe />
      </OpProvider>,
    );
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("error:none:load failed");
  });

  it("returns to loading while a new promise is pending, then settles for it", async () => {
    const first = createFakeOp();
    const second = createFakeOp();
    let release: (value: typeof second.op) => void = () => undefined;
    const pending = new Promise<typeof second.op>((resolve) => {
      release = resolve;
    });
    const { rerender } = render(
      <OpProvider op={Promise.resolve(first.op)}>
        <Probe />
      </OpProvider>,
    );
    await flush();
    rerender(
      <OpProvider op={pending}>
        <Probe />
      </OpProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("loading:none:");
    release(second.op);
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("ready:op:");
  });

  it("ignores a promise that settles after unmount", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let release: (value: null) => void = () => undefined;
    const pending = new Promise<null>((resolve) => {
      release = resolve;
    });
    const { unmount } = render(
      <OpProvider op={pending}>
        <Probe />
      </OpProvider>,
    );
    unmount();
    release(null);
    await flush();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("works under StrictMode", async () => {
    const { op } = createFakeOp();
    render(
      <StrictMode>
        <OpProvider op={Promise.resolve(op)}>
          <Probe />
        </OpProvider>
      </StrictMode>,
    );
    await flush();
    expect(screen.getByTestId("probe").textContent).toBe("ready:op:");
  });
});

describe("useOpenPurchase", () => {
  it("throws a plain Error outside OpProvider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow("useOpenPurchase must be used inside <OpProvider>.");
    error.mockRestore();
  });
});

import { revealSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProjectionStore, type ProjectionStoreOptions } from "./projection-store.js";
import { COUNTRY, projection, reply } from "./projection.fixtures.js";
import type { ProjectReply, ProjectRequest } from "./types.js";

interface Call {
  payload: ProjectRequest;
  signal: AbortSignal;
  resolve: (value: ProjectReply) => void;
  reject: (reason: unknown) => void;
}

function setup(overrides: Partial<ProjectionStoreOptions> = {}) {
  const calls: Call[] = [];
  let tag = "en";
  const onUnavailable = vi.fn();
  const store = createProjectionStore({
    request: (payload, signal) =>
      new Promise((resolve, reject) => {
        calls.push({ payload, signal, resolve, reject });
      }),
    enrich: (...[answer, , country]) =>
      Promise.resolve(
        projection(
          answer.schema.fields,
          {},
          {
            complete: answer.schema.complete,
            ...(country !== undefined && { country }),
          },
        ),
      ),
    locale: () => tag,
    onUnavailable,
    ...overrides,
  });
  return {
    store,
    calls,
    onUnavailable,
    setTag: (next: string) => {
      tag = next;
    },
  };
}

const ok = reply([COUNTRY]);
const countryOf = (call: Call | undefined) =>
  call?.payload.country && revealSensitive(call.payload.country);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("projection store", () => {
  it("asks for the first projection with the locale and applies the reply before it notifies", async () => {
    const { store, calls } = setup();
    const order: string[] = [];
    store.onApply(() => order.push("apply"));
    store.subscribe(() => order.push("notify"));
    store.refresh();
    expect(calls[0]?.payload).toEqual({ mode: "billing", locale: "en" });
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["apply", "notify"]);
    expect(store.get()?.complete).toBe(true);
  });

  it("sends one request for five quick country changes, after 200 ms", async () => {
    const { store, calls } = setup();
    for (const country of ["US", "DE", "CA", "FR", "AU"]) store.countryChanged(country);
    await vi.advanceTimersByTimeAsync(199);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(countryOf(calls[0])).toBe("AU");
  });

  it("ignores a value that is not two letters, and a change back to the last country", async () => {
    const { store, calls } = setup();
    store.countryChanged("US");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    store.countryChanged("U");
    store.countryChanged("");
    store.countryChanged("DE");
    store.countryChanged("us");
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);
  });

  it("aborts the request in flight and drops its late reply", async () => {
    const { store, calls } = setup();
    store.countryChanged("US");
    await vi.advanceTimersByTimeAsync(200);
    store.countryChanged("DE");
    await vi.advanceTimersByTimeAsync(200);
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[1]?.resolve(reply([COUNTRY], {}, {}));
    calls[0]?.resolve(reply([]));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()?.fields).toHaveLength(1);
    expect(store.get()?.country).toBe("DE");
  });

  it("retries an incomplete schema at 2, 5 and 10 s, then stops", async () => {
    const { store, calls } = setup();
    store.refresh();
    for (const wait of [2000, 5000, 10_000]) {
      calls.at(-1)?.resolve(reply([], {}, { complete: false }));
      await vi.advanceTimersByTimeAsync(wait - 1);
      const before = calls.length;
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(before + 1);
    }
    calls.at(-1)?.resolve(reply([], {}, { complete: false }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(4);
  });

  it("keeps the previous projection when a request fails and warns once", async () => {
    const { store, calls, onUnavailable } = setup();
    store.refresh();
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    store.refresh();
    calls[1]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    store.refresh();
    calls[2]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()?.complete).toBe(true);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
  });

  it("retries a failed country change although the fields are complete, then lets the customer choose it again", async () => {
    const { store, calls } = setup();
    store.countryChanged("US");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    store.countryChanged("CA");
    await vi.advanceTimersByTimeAsync(200);
    expect(countryOf(calls[1])).toBe("CA");
    calls[1]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(countryOf(calls[2])).toBe("CA");
    for (const wait of [5000, 10_000]) {
      calls.at(-1)?.reject(new Error("down"));
      await vi.advanceTimersByTimeAsync(wait);
    }
    calls.at(-1)?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    const before = calls.length;
    // The fields still belong to the US, so choosing CA again is not ignored.
    store.countryChanged("CA");
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(before + 1);
    expect(countryOf(calls.at(-1))).toBe("CA");
  });

  it("settle sends a pending country change and waits for the reply", async () => {
    const { store, calls } = setup();
    store.countryChanged("US");
    let isSettled = false;
    void store.settle().then(() => {
      isSettled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(isSettled).toBe(false);
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(isSettled).toBe(true);
  });

  it("settle gives up after 3 s and also when the request fails", async () => {
    const { store, calls } = setup();
    store.refresh();
    let isSettled = false;
    void store.settle().then(() => {
      isSettled = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(isSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isSettled).toBe(true);
    store.refresh();
    const failing = store.settle();
    calls.at(-1)?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    await expect(failing).resolves.toBeUndefined();
  });

  it("asks again for a new locale only when it changed", () => {
    const { store, calls, setTag } = setup();
    store.refresh();
    store.relocalize();
    expect(calls).toHaveLength(1);
    setTag("ar");
    store.relocalize();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.payload.locale).toBe("ar");
  });

  it("drops a reply that arrives after dispose", async () => {
    const { store, calls } = setup();
    store.refresh();
    store.dispose();
    calls[0]?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toBeUndefined();
    expect(calls[0]?.signal.aborted).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLatestRequest } from "./latest-request.js";

interface Reply {
  key: string | undefined;
  isComplete: boolean;
}

interface Call {
  key: string | undefined;
  locale: string;
  signal: AbortSignal;
  resolve: (value: Reply) => void;
  reject: (reason: unknown) => void;
}

function setup() {
  const calls: Call[] = [];
  let tag = "en";
  const onUnavailable = vi.fn();
  const store = createLatestRequest<string, Reply>({
    request: (key, locale, signal) =>
      new Promise((resolve, reject) => {
        calls.push({ key, locale, signal, resolve, reject });
      }),
    keyOf: (reply) => reply.key,
    isComplete: (reply) => reply.isComplete,
    locale: () => tag,
    onUnavailable,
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

const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("latest request", () => {
  it("asks with the locale and applies a reply before it notifies", async () => {
    const { store, calls } = setup();
    const order: string[] = [];
    store.onApply(() => order.push("apply"));
    store.subscribe(() => order.push("notify"));
    store.refresh();
    expect(calls[0]).toMatchObject({ key: undefined, locale: "en" });
    calls[0]?.resolve({ key: "US", isComplete: true });
    await settled();
    expect(order).toEqual(["apply", "notify"]);
    expect(store.get()).toEqual({ key: "US", isComplete: true });
  });

  it("sends one request for quick changes, after 200 ms", async () => {
    const { store, calls } = setup();
    for (const key of ["US", "DE", "CA"]) store.change(key);
    await vi.advanceTimersByTimeAsync(199);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.map((call) => call.key)).toEqual(["CA"]);
  });

  it("ignores a change back to the key it already has, and drops the pending one", async () => {
    const { store, calls } = setup();
    store.refresh();
    calls[0]?.resolve({ key: "US", isComplete: true });
    await settled();
    store.change("DE");
    store.change("US");
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);
  });

  it("aborts the older request and drops its reply", async () => {
    const { store, calls } = setup();
    store.change("US");
    await vi.advanceTimersByTimeAsync(200);
    store.change("DE");
    await vi.advanceTimersByTimeAsync(200);
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[0]?.resolve({ key: "US", isComplete: true });
    await settled();
    expect(store.get()).toBeUndefined();
    calls[1]?.resolve({ key: "DE", isComplete: true });
    await settled();
    expect(store.get()?.key).toBe("DE");
  });

  it("asks again at 2, 5 and 10 s while the reply is incomplete, then stops", async () => {
    const { store, calls } = setup();
    store.refresh();
    const answer = async (): Promise<void> => {
      calls.at(-1)?.resolve({ key: "US", isComplete: false });
      await settled();
    };
    await answer();
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await answer();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(3);
    await answer();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(4);
    await answer();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(4);
  });

  it("a complete reply restarts the retry schedule", async () => {
    const { store, calls } = setup();
    store.refresh();
    calls[0]?.resolve({ key: "US", isComplete: false });
    await vi.advanceTimersByTimeAsync(2000);
    calls[1]?.resolve({ key: "US", isComplete: true });
    await settled();
    store.refresh();
    calls[2]?.resolve({ key: "US", isComplete: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls).toHaveLength(4);
  });

  it("reports unavailable once, retries, and after the last retry a failed key can be chosen again", async () => {
    const { store, calls, onUnavailable } = setup();
    store.refresh();
    calls[0]?.resolve({ key: "US", isComplete: true });
    await settled();
    store.change("DE");
    await vi.advanceTimersByTimeAsync(200);
    for (const delay of [0, 2000, 5000, 10_000]) {
      await vi.advanceTimersByTimeAsync(delay);
      calls.at(-1)?.reject(new Error("down"));
      await settled();
    }
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    const before = calls.length;
    store.change("DE");
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(before + 1);
    expect(calls.at(-1)?.key).toBe("DE");
  });

  it("relocalizes only when the locale changed", async () => {
    const { store, calls, setTag } = setup();
    store.refresh();
    calls[0]?.resolve({ key: "US", isComplete: true });
    await settled();
    store.relocalize();
    expect(calls).toHaveLength(1);
    setTag("ar");
    store.relocalize();
    expect(calls[1]).toMatchObject({ key: "US", locale: "ar" });
  });

  it("settle sends a pending change and waits for the request, but at most 3 s", async () => {
    const { store, calls } = setup();
    store.change("US");
    let isDone = false;
    void store.settle().then(() => {
      isDone = true;
    });
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isDone).toBe(true);
  });

  it("settle returns when the request answers", async () => {
    const { store, calls } = setup();
    store.refresh();
    let isDone = false;
    void store.settle().then(() => {
      isDone = true;
    });
    calls[0]?.resolve({ key: undefined, isComplete: true });
    await settled();
    expect(isDone).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("dispose aborts, drops a late reply and leaves no timer", async () => {
    const { store, calls } = setup();
    store.refresh();
    store.change("DE");
    store.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[0]?.resolve({ key: "US", isComplete: false });
    await settled();
    expect(store.get()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

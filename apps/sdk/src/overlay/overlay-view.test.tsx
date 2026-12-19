// @vitest-environment jsdom
// Tests the overlay views: labelled container, focus, Close and Escape, form post, and message origin checks.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { markSensitive } from "@openpurchase/core/lib";
import type { NextActionView, PresenterOutcome } from "@openpurchase/core/ports";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OverlayView, REDIRECT_STALL_MS } from "./overlay-view.jsx";

const API = "http://localhost:5252";
const ACS = "http://127.0.0.1:5252";
const POLL = { poll_status: { poll_id: "poll_1", frequency: "5", delay_in_secs: "2" } };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const challengeAt = (url: string): NextActionView => ({
  type: "three_ds_challenge",
  request: { url, fieldName: "creq", value: markSensitive("creq-value") },
  messageOrigins: [API, ACS],
});
const challenge = challengeAt(`${ACS}/mock-acs`);
const redirect: NextActionView = {
  type: "redirect",
  url: `${API}/mock-redirect-frame`,
  target: "frame",
  messageOrigins: [API],
};

function fakeClock() {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    setTimeout: (callback: () => void) => {
      timers.set(next, callback);
      return next++;
    },
    clearTimeout: (handle: unknown) => {
      if (typeof handle === "number") timers.delete(handle);
    },
    fire: () => {
      for (const [id, callback] of [...timers]) {
        timers.delete(id);
        callback();
      }
    },
  };
}

function setup(view: NextActionView) {
  const outcomes: PresenterOutcome[] = [];
  const escapes = new Set<() => void>();
  const clock = fakeClock();
  const submitted: { form: HTMLFormElement; target: string; order: number }[] = [];
  let calls = 0;
  const listenerOrder: number[] = [];
  const original = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (...args: Parameters<Window["addEventListener"]>) => {
      if (args[0] === "message") listenerOrder.push(calls++);
      original(...args);
    },
  );
  // jsdom swaps the frame's window on navigation; a browser keeps it, so the test keeps it too.
  const loaded: string[] = [];
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation((url: string) => {
    loaded.push(url);
  });
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
    this: HTMLFormElement,
  ) {
    submitted.push({ form: this, target: this.target, order: calls++ });
  });
  const result = render(
    <OverlayView
      view={view}
      onOutcome={(outcome) => outcomes.push(outcome)}
      subscribeEscape={(listener) => {
        escapes.add(listener);
        return () => escapes.delete(listener);
      }}
      clock={clock}
    />,
  );
  const frame = (): HTMLIFrameElement => {
    const element = result.container.querySelector("iframe");
    if (!element) throw new Error("no frame");
    return element;
  };
  // The frame is gone once the view settles, so its window is read now.
  const frameWindow = result.container.querySelector("iframe")?.contentWindow ?? null;
  const post = (
    data: unknown,
    origin: string,
    source: MessageEventSource | null = frameWindow,
  ): void => {
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
    });
  };
  return { outcomes, escapes, clock, submitted, listenerOrder, loaded, frame, post };
}

describe("overlay container", () => {
  it("is a modal dialog named by its title, with focus inside", () => {
    setup(challenge);
    const dialog = screen.getByRole("dialog", { name: "Verify your payment" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);
  });

  it("dismisses with reason close on the Close button", () => {
    const { outcomes } = setup(challenge);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(outcomes).toEqual([{ type: "dismissed", reason: "close" }]);
  });

  it("dismisses with reason escape on Escape inside the overlay", () => {
    const { outcomes } = setup(challenge);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(outcomes).toEqual([{ type: "dismissed", reason: "escape" }]);
  });

  it("dismisses on the loader's escape event, once even when both Escape paths fire", () => {
    const { outcomes, escapes } = setup(challenge);
    act(() => {
      for (const listener of escapes) listener();
    });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(outcomes).toEqual([{ type: "dismissed", reason: "escape" }]);
  });

  it("shows a busy status and drops the frame and Close once settled, keeping focus in the dialog", () => {
    const { frame } = setup(challenge);
    expect(frame()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("status").textContent).toBe("Confirming your payment…");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });
});

describe("three_ds_challenge view", () => {
  it("renders a sandboxed, referrer-less nested frame with a title", () => {
    const { frame } = setup(challenge);
    const element = frame();
    expect(element.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(element.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(element.getAttribute("allow")).toBe("");
    expect(element.title).toBe("Card authentication");
    expect(element.getAttribute("style")).toBeNull();
  });

  it("posts the creq form into the frame, after the message listener is armed", () => {
    const { submitted, listenerOrder, frame } = setup(challenge);
    expect(submitted).toHaveLength(1);
    const [post] = submitted;
    expect(post?.form.getAttribute("action")).toBe(`${ACS}/mock-acs`);
    expect(post?.form.method).toBe("post");
    expect(post?.target).toBe(frame().name);
    const input = post?.form.querySelector("input");
    expect([input?.name, input?.value, input?.type]).toEqual(["creq", "creq-value", "hidden"]);
    expect(listenerOrder[0]).toBeLessThan(post?.order ?? -1);
  });

  it("completes on the first valid message from the frame on an allowed origin", () => {
    const { outcomes, post } = setup(challenge);
    post(POLL, API);
    post(POLL, API);
    expect(outcomes).toEqual([
      {
        type: "completed",
        message: { kind: "poll_status", pollId: "poll_1", frequency: 5, delaySecs: 2 },
      },
    ]);
  });

  it("accepts a message posted by the ACS-side authorize origin too", () => {
    const { outcomes, post } = setup(challenge);
    post({ openurl_if_required: "https://x.test/" }, ACS);
    expect(outcomes).toEqual([{ type: "completed", message: { kind: "openurl_if_required" } }]);
  });

  it("ignores a message from an origin that is not allowed", () => {
    const { outcomes, post } = setup(challenge);
    post(POLL, "https://evil.example");
    expect(outcomes).toEqual([]);
  });

  it("ignores a message from another window, even on an allowed origin", () => {
    const { outcomes, post } = setup(challenge);
    post(POLL, API, window);
    post(POLL, API, null);
    expect(outcomes).toEqual([]);
  });

  it("ignores a message that does not match the schema", () => {
    const { outcomes, post } = setup(challenge);
    post({ poll_status: { poll_id: "" } }, API);
    post("poll_status", API);
    expect(outcomes).toEqual([]);
  });

  it("dismisses instead of posting when the URL is not http(s)", () => {
    const { outcomes, submitted } = setup(challengeAt("javascript:alert(1)"));
    expect(submitted).toHaveLength(0);
    expect(outcomes).toEqual([{ type: "dismissed", reason: "close" }]);
  });
});

describe("redirect view", () => {
  it("loads the URL into a titled nested frame", () => {
    const { frame, loaded } = setup(redirect);
    expect(screen.getByRole("dialog", { name: "Complete your payment" })).toBeTruthy();
    expect(loaded).toEqual([`${API}/mock-redirect-frame`]);
    expect(frame().title).toBe("Payment provider");
    expect(frame().getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
  });

  it("completes on a backend message from the API origin", () => {
    const { outcomes, post } = setup(redirect);
    post({ openurl_if_required: "https://x.test/" }, API);
    expect(outcomes).toEqual([{ type: "completed", message: { kind: "openurl_if_required" } }]);
  });

  it("does not trust the ACS-side origin", () => {
    const { outcomes, post } = setup(redirect);
    post(POLL, ACS);
    expect(outcomes).toEqual([]);
  });

  it("explains the wait after 60 s without a message and leaves the decision to the engine", () => {
    const { clock, outcomes } = setup(redirect);
    expect(REDIRECT_STALL_MS).toBe(60_000);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => {
      clock.fire();
    });
    expect(screen.getByRole("status").textContent).toContain("taking longer than expected");
    expect(outcomes).toEqual([]);
  });

  it("dismisses instead of loading a script URL", () => {
    const { outcomes } = setup({ ...redirect, url: "javascript:alert(1)" });
    expect(outcomes).toEqual([{ type: "dismissed", reason: "close" }]);
  });
});

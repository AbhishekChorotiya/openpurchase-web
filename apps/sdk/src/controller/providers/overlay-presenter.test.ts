// Tests for the overlay presenter over a fake host link and a fake overlay sibling link.
import type { NextActionView, PresenterOutcome } from "@openpurchase/core/ports";
import { markSensitive } from "@openpurchase/core/lib";
import { describe, expect, it, vi } from "vitest";

import type { OverlaySiblingLink } from "../../shared/protocol/links.js";
import { createOverlayRegistry } from "../registry/overlay-registry.js";
import { createOverlayPresenter } from "./overlay-presenter.js";

const challenge: NextActionView = {
  type: "three_ds_challenge",
  request: {
    url: "https://bank.example/acs",
    fieldName: "creq",
    value: markSensitive("secret-creq"),
  },
  messageOrigins: ["https://api.example"],
};

function setup(request = vi.fn().mockResolvedValue({ accepted: true })) {
  const registry = createOverlayRegistry();
  registry.expect("ov_a");
  let outcomeListener: ((outcome: PresenterOutcome) => void) | undefined;
  const off = vi.fn();
  const emit = vi.fn();
  const link = {
    emit,
    on: vi.fn((...args: [string, (outcome: PresenterOutcome) => void]) => {
      outcomeListener = args[1];
      return off;
    }),
    close: vi.fn(),
  } as unknown as OverlaySiblingLink;
  registry.link("ov_a", link);
  const hostEmit = vi.fn();
  const presenter = createOverlayPresenter({ host: { request, emit: hostEmit }, registry });
  return { presenter, request, emit, hostEmit, registry, off, outcome: () => outcomeListener };
}

describe("createOverlayPresenter", () => {
  it("asks the loader for the view type, then sends the view only on the overlay link", async () => {
    const { presenter, request, emit, outcome } = setup();
    const done = presenter.present(challenge, { signal: new AbortController().signal });
    await vi.waitFor(() => {
      expect(emit).toHaveBeenCalledWith("view.show", challenge);
    });
    expect(request).toHaveBeenCalledWith(
      "overlay.request",
      { view: "three_ds_challenge" },
      expect.objectContaining({ timeoutMs: expect.any(Number) as number }),
    );
    // SECURITY: the creq never rides the host link.
    expect(JSON.stringify(request.mock.calls)).not.toContain("secret-creq");
    const message = { kind: "openurl_if_required" } as const;
    outcome()?.({ type: "completed", message });
    await expect(done).resolves.toEqual({ type: "completed", message });
  });

  it("resolves a dismissal from the overlay as is", async () => {
    const { presenter, emit, outcome } = setup();
    const done = presenter.present(challenge, { signal: new AbortController().signal });
    await vi.waitFor(() => {
      expect(emit).toHaveBeenCalled();
    });
    outcome()?.({ type: "dismissed", reason: "escape" });
    await expect(done).resolves.toEqual({ type: "dismissed", reason: "escape" });
  });

  it("resolves dismissed, without sending the view, when the loader refuses", async () => {
    const { presenter, emit } = setup(vi.fn().mockResolvedValue({ accepted: false }));
    await expect(
      presenter.present(challenge, { signal: new AbortController().signal }),
    ).resolves.toEqual({ type: "dismissed", reason: "close" });
    expect(emit).not.toHaveBeenCalled();
  });

  it("resolves dismissed when the request fails or times out, and never rejects", async () => {
    const { presenter } = setup(vi.fn().mockRejectedValue(new Error("rpc_timeout")));
    await expect(
      presenter.present(challenge, { signal: new AbortController().signal }),
    ).resolves.toMatchObject({ type: "dismissed" });
  });

  it("resolves dismissed when no overlay linked", async () => {
    const registry = createOverlayRegistry();
    const presenter = createOverlayPresenter({
      host: { request: vi.fn().mockResolvedValue({ accepted: true }), emit: vi.fn() },
      registry,
    });
    await expect(
      presenter.present(challenge, { signal: new AbortController().signal }),
    ).resolves.toMatchObject({ type: "dismissed" });
  });

  it("stops listening and resolves dismissed when the signal aborts", async () => {
    const { presenter, emit, off } = setup();
    const abort = new AbortController();
    const done = presenter.present(challenge, { signal: abort.signal });
    await vi.waitFor(() => {
      expect(emit).toHaveBeenCalled();
    });
    abort.abort();
    await expect(done).resolves.toMatchObject({ type: "dismissed" });
    expect(off).toHaveBeenCalled();
  });

  it("does not ask the loader when already aborted", async () => {
    const { presenter, request } = setup();
    const abort = new AbortController();
    abort.abort();
    await presenter.present(challenge, { signal: abort.signal });
    expect(request).not.toHaveBeenCalled();
  });

  it("release tells the loader and forgets the overlay once, only if a view was requested", async () => {
    const { presenter, hostEmit, registry } = setup();
    presenter.release();
    expect(hostEmit).not.toHaveBeenCalled();
    const done = presenter.present(
      {
        type: "redirect",
        url: "https://b.example",
        target: "frame",
        messageOrigins: ["https://api.example"],
      },
      { signal: AbortSignal.abort() },
    );
    await done;
    expect(hostEmit).not.toHaveBeenCalled();

    const live = setup();
    const pending = live.presenter.present(challenge, { signal: new AbortController().signal });
    await vi.waitFor(() => {
      expect(live.emit).toHaveBeenCalled();
    });
    live.outcome()?.({ type: "dismissed", reason: "close" });
    await pending;
    live.presenter.release();
    live.presenter.release();
    expect(live.hostEmit).toHaveBeenCalledOnce();
    expect(live.hostEmit).toHaveBeenCalledWith("overlay.release", {});
    expect(live.registry.current()).toBeUndefined();
    expect(registry.current()).toBeDefined();
  });
});

// Tests for the overlay manager: gating on a confirm in flight, one frame per confirm, cleanup on release and destroy.
import { describe, expect, it, vi } from "vitest";

import type { OverlayFrame } from "./create-overlay-frame.js";
import { createOverlayManager } from "./overlay-manager.js";

function fakeFrame(frameId = "ov_a") {
  return { frameId, show: vi.fn<() => void>(), remove: vi.fn<() => void>() };
}

function setup(isInFlight = true) {
  const state = { isInFlight };
  const frames: ReturnType<typeof fakeFrame>[] = [];
  const createFrame = vi.fn((): Promise<OverlayFrame> => {
    const frame = fakeFrame(`ov_${frames.length}`);
    frames.push(frame);
    return Promise.resolve(frame);
  });
  const onRemoved = vi.fn();
  const manager = createOverlayManager({
    isConfirmInFlight: () => state.isInFlight,
    createFrame,
    onRemoved,
  });
  return { manager, state, frames, createFrame, onRemoved };
}

describe("createOverlayManager", () => {
  it("refuses a request, creating nothing, when no confirm is in flight", async () => {
    const { manager, createFrame } = setup(false);
    await expect(manager.request()).resolves.toEqual({ accepted: false });
    expect(createFrame).not.toHaveBeenCalled();
  });

  it("creates the overlay on the first request and shows it", async () => {
    const { manager, frames } = setup();
    await expect(manager.request()).resolves.toEqual({ accepted: true });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.show).toHaveBeenCalledOnce();
  });

  it("reuses the overlay for a second request in the same confirm, creating it once for concurrent ones", async () => {
    const { manager, frames, createFrame } = setup();
    await Promise.all([manager.request(), manager.request()]);
    await manager.request();
    expect(createFrame).toHaveBeenCalledOnce();
    expect(frames[0]?.show).toHaveBeenCalledTimes(3);
  });

  it("refuses when the frame cannot be created and tries again on the next request", async () => {
    const { manager, createFrame } = setup();
    createFrame.mockRejectedValueOnce(new Error("frame_handshake_timeout"));
    await expect(manager.request()).resolves.toEqual({ accepted: false });
    await expect(manager.request()).resolves.toEqual({ accepted: true });
    expect(createFrame).toHaveBeenCalledTimes(2);
  });

  it("release removes the overlay once and tells the controller", async () => {
    const { manager, frames, onRemoved } = setup();
    await manager.request();
    manager.release();
    manager.release();
    await Promise.resolve();
    expect(frames[0]?.remove).toHaveBeenCalledOnce();
    expect(onRemoved).toHaveBeenCalledOnce();
    expect(onRemoved).toHaveBeenCalledWith("ov_0");
  });

  it("a request after release creates a fresh overlay", async () => {
    const { manager, frames } = setup();
    await manager.request();
    manager.release();
    await manager.request();
    expect(frames).toHaveLength(2);
    expect(frames[1]?.show).toHaveBeenCalledOnce();
  });

  it("destroy removes the overlay without telling the controller", async () => {
    const { manager, frames, onRemoved } = setup();
    await manager.request();
    manager.destroy();
    await Promise.resolve();
    expect(frames[0]?.remove).toHaveBeenCalledOnce();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("removes a frame that finishes starting after the release, and never shows it", async () => {
    const { manager, createFrame, onRemoved } = setup();
    const late = fakeFrame("ov_late");
    let finish: (frame: OverlayFrame) => void = () => undefined;
    createFrame.mockReturnValueOnce(
      new Promise<OverlayFrame>((resolve) => {
        finish = resolve;
      }),
    );
    const request = manager.request();
    manager.release();
    finish(late);
    await expect(request).resolves.toEqual({ accepted: false });
    expect(late.show).not.toHaveBeenCalled();
    expect(late.remove).toHaveBeenCalledOnce();
    expect(onRemoved).toHaveBeenCalledWith("ov_late");
  });

  it("does not show a frame when the confirm ended while it started", async () => {
    const { manager, state, createFrame } = setup();
    const late = fakeFrame();
    createFrame.mockImplementationOnce(() => {
      state.isInFlight = false;
      return Promise.resolve(late);
    });
    await expect(manager.request()).resolves.toEqual({ accepted: false });
    expect(late.show).not.toHaveBeenCalled();
  });
});

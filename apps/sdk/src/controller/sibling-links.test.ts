// Tests for the sibling link wiring: which frames may link, and what a rejected hello logs.
import { safe } from "@openpurchase/core/telemetry";
import { describe, expect, it, vi } from "vitest";

import { createEngineHolder } from "./engine-holder.js";
import { createCvcContext } from "./registry/cvc-context.js";
import { createFrameRegistry } from "./registry/frame-registry.js";
import { createOverlayRegistry } from "./registry/overlay-registry.js";
import { startSiblingLinks } from "./sibling-links.js";

interface Captured {
  isExpected: (frameId: string) => boolean;
  onLink: (link: { frameId: string; port: MessagePort }) => void;
}
let captured: Captured | undefined;

vi.mock("../shared/protocol/handshake.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  acceptSiblingLinks: (boot: unknown, options: Captured) => {
    captured = options;
    return { forget: vi.fn() };
  },
}));

function setup() {
  const logger = { log: vi.fn() };
  const overlayRegistry = createOverlayRegistry();
  const registry = createFrameRegistry();
  startSiblingLinks({ runtime: "controller" } as never, {
    sdkOrigin: "https://sdk.example",
    logger: logger as never,
    registry,
    overlayRegistry,
    cvcContext: createCvcContext(registry),
    engineHolder: createEngineHolder(),
    reportRejection: vi.fn(),
  });
  if (!captured) throw new Error("acceptSiblingLinks was not called");
  return { logger, overlayRegistry, registry, options: captured };
}

describe("startSiblingLinks", () => {
  it("asks the frame registry about element frames", () => {
    const { options, registry } = setup();
    expect(options.isExpected("el_a")).toBe(false);
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    expect(options.isExpected("el_a")).toBe(true);
  });

  it("accepts a hello from an announced overlay that has no link yet, without logging", () => {
    const { options, overlayRegistry, logger } = setup();
    overlayRegistry.expect("ov_a");
    expect(options.isExpected("ov_a")).toBe(true);
    expect(logger.log).not.toHaveBeenCalled();
  });

  it("logs security.message_rejected for a hello from an overlay that was never announced", () => {
    const { options, logger } = setup();
    expect(options.isExpected("ov_x")).toBe(false);
    expect(logger.log).toHaveBeenCalledWith(
      "security.message_rejected",
      {
        channel: safe("controller-overlay"),
        type: safe("link.hello"),
        reason: safe("unexpected_frame"),
      },
      "WARN",
    );
  });
});

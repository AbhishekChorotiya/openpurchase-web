// Complete fakes of core's ports and of the controller's collaborators; a test overrides the members it reads.
import type { ClockPort, DevicePort, HttpPort } from "@openpurchase/core/ports";
import type { Logger } from "@openpurchase/core/telemetry";
import { vi } from "vitest";

export function fakeLogger(): Logger {
  return { log: vi.fn(), flush: vi.fn(), destroy: vi.fn() };
}

export function fakePorts(): { http: HttpPort; clock: ClockPort; device: DevicePort } {
  return {
    http: { send: vi.fn() },
    clock: { now: () => 0, setTimeout: vi.fn(), clearTimeout: vi.fn() },
    device: { browserName: () => undefined, browserInfo: vi.fn() },
  };
}

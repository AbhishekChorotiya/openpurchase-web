// A SessionEngine whose members are mocks; a test overrides the ones it reads.
import type { SessionEngine } from "@openpurchase/core/session";
import { vi } from "vitest";

export function fakeEngine(parts: Partial<SessionEngine> = {}): SessionEngine {
  return {
    snapshot: { getState: vi.fn(), subscribe: vi.fn() },
    confirm: vi.fn(),
    refresh: vi.fn(),
    sdkConfig: vi.fn(),
    consentIntent: vi.fn(),
    destroy: vi.fn(),
    formSchema: vi.fn(),
    formProjection: vi.fn(),
    validateForm: vi.fn(),
    ...parts,
  };
}

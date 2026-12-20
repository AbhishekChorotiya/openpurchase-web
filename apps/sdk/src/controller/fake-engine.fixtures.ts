// A SessionEngine whose members are mocks; a test overrides the ones it reads.
import type { SessionEngine, TokenizationEngine } from "@openpurchase/core/session";
import { vi } from "vitest";

// The engine's wallet side with every member a mock; a test overrides the ones it reads.
export function fakeWallets(
  parts: Partial<SessionEngine["wallets"]> = {},
): SessionEngine["wallets"] {
  return {
    prepare: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
    sheet: vi.fn(() => Promise.resolve({ status: "pending" as const })),
    openSheet: vi.fn(),
    closeSheet: vi.fn(),
    release: vi.fn(),
    authorize: vi.fn(),
    merchantSession: vi.fn(),
    createOrder: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
    busy: { getState: () => false, subscribe: vi.fn(() => vi.fn()) },
    startRefusal: vi.fn(() => undefined),
    dispose: vi.fn(),
    ...parts,
  };
}

export function fakeEngine(parts: Partial<SessionEngine> = {}): SessionEngine {
  return {
    snapshot: { getState: vi.fn(), subscribe: vi.fn() },
    confirm: vi.fn(),
    handleNextAction: vi.fn(),
    refresh: vi.fn(),
    sdkConfig: vi.fn(),
    consentIntent: vi.fn(),
    destroy: vi.fn(),
    formSchema: vi.fn(),
    formProjection: vi.fn(),
    validateForm: vi.fn(),
    wallets: fakeWallets(),
    ...parts,
  };
}

// A TokenizationEngine whose members are mocks; a test overrides the ones it reads.
export function fakeTokenizationEngine(
  parts: Partial<TokenizationEngine> = {},
): TokenizationEngine {
  return {
    snapshot: { getState: vi.fn(), subscribe: vi.fn() },
    tokenize: vi.fn(),
    refresh: vi.fn(),
    destroy: vi.fn(),
    ...parts,
  };
}

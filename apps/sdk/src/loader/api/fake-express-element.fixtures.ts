// An express checkout element whose members are mocks; a test overrides the ones it reads.
import type { ExpressCheckoutElement } from "@openpurchase/core/public";
import { vi } from "vitest";

export function fakeExpressElement(
  parts: Partial<ExpressCheckoutElement> = {},
): ExpressCheckoutElement {
  return {
    mount: vi.fn(),
    unmount: vi.fn(),
    destroy: vi.fn(),
    update: vi.fn(),
    focus: vi.fn(),
    blur: vi.fn(),
    on: vi.fn(() => vi.fn()),
    ...parts,
  };
}

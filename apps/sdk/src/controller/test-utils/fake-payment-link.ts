// A payment sibling link whose members are mocks; a test overrides the ones it reads.
import { vi } from "vitest";

import type { PaymentSiblingLink } from "../../shared/protocol/payment-links.js";

export function fakePaymentLink(parts: Partial<PaymentSiblingLink> = {}): PaymentSiblingLink {
  return {
    request: vi.fn(),
    emit: vi.fn(),
    handle: vi.fn(),
    on: vi.fn(),
    close: vi.fn(),
    ...parts,
  };
}

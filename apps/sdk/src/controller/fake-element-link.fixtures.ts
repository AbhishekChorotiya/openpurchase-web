// An element sibling link whose members are mocks; a test overrides the ones it reads.
import { vi } from "vitest";

import type { ElementSiblingLink } from "../shared/protocol/element-links.js";

export function fakeElementLink(parts: Partial<ElementSiblingLink> = {}): ElementSiblingLink {
  return {
    request: vi.fn(),
    emit: vi.fn(),
    on: vi.fn(),
    close: vi.fn(),
    ...parts,
  };
}

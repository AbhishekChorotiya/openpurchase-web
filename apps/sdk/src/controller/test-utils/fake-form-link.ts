// A form sibling link whose members are mocks; a test overrides the ones it reads.
import { vi } from "vitest";

import type { FormSiblingLink } from "../../shared/protocol/form-links.js";

export function fakeFormLink(parts: Partial<FormSiblingLink> = {}): FormSiblingLink {
  return {
    request: vi.fn(),
    emit: vi.fn(),
    handle: vi.fn(),
    on: vi.fn(),
    close: vi.fn(),
    ...parts,
  };
}

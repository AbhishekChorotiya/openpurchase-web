// Unmounts rendered trees after each test (Testing Library only does this itself with global hooks).
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

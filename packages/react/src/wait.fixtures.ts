import { act } from "@testing-library/react";

/** Lets pending promises and `setTimeout(0)` callbacks run inside `act`. */
export async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

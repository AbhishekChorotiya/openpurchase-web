// Typing card data into the SDK frames. The fields mask per keystroke, so each one gets a real
// click and then keystrokes; `fill()` would bypass the masking.
import type { FrameLocator } from "@playwright/test";

const TEST_CARD = { number: "4242424242424242", expiry: "1230", cvc: "123" } as const;

export type CardInput = "cardnumber" | "exp-date" | "cvc" | "ccname";

/** Click an input in an element frame, then type into it. */
export async function typeInto(frame: FrameLocator, name: CardInput, text: string): Promise<void> {
  const field = frame.locator(`input[name="${name}"]`);
  await field.click();
  await field.pressSequentially(text);
}

/** Types the test card into the combined card element's frame. */
export async function fillCombinedCard(frame: FrameLocator): Promise<void> {
  await typeInto(frame, "cardnumber", TEST_CARD.number);
  await typeInto(frame, "exp-date", TEST_CARD.expiry);
  await typeInto(frame, "cvc", TEST_CARD.cvc);
}

// Keyboard and paste handling shared by every card number input: backspace over group spaces and pasted separators.
import type { ClipboardEvent, KeyboardEvent } from "react";

type Update = (raw: string, caret: number) => void;

/** Backspace over a group space would only move the caret; delete the digit before it instead. */
export function handleNumberBackspace(
  event: KeyboardEvent<HTMLInputElement>,
  update: Update,
): void {
  const { selectionStart: start, selectionEnd: end, value } = event.currentTarget;
  if (event.key !== "Backspace" || start === null || start !== end || start < 2) return;
  if (value[start - 1] !== " ") return;
  event.preventDefault();
  update(value.slice(0, start - 2) + value.slice(start), start - 2);
}

/** Pasted text may carry spaces and dashes; the masker keeps only digits. */
export function handleNumberPaste(event: ClipboardEvent<HTMLInputElement>, update: Update): void {
  const text = event.clipboardData.getData("text");
  const { selectionStart: start, selectionEnd: end, value } = event.currentTarget;
  if (start === null || end === null) return;
  event.preventDefault();
  update(value.slice(0, start) + text + value.slice(end), start + text.length);
}

// Tests for the overlay dialog: modal open/close, scroll lock, focus capture and restore, Escape, fallback (jsdom).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createOverlayDialog } from "./overlay-dialog.js";

const root = document.documentElement;

// jsdom has no modal dialogs; model what the browser does (open attribute, `close` event).
function installModalDialog(): void {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    queueMicrotask(() => {
      this.dispatchEvent(new Event("close"));
    });
  };
}

const created: ReturnType<typeof createOverlayDialog>[] = [];
function setup() {
  const iframe = document.createElement("iframe");
  const onEscape = vi.fn();
  const dialog = createOverlayDialog(iframe, { label: "Payment verification", onEscape });
  document.body.append(dialog.element);
  created.push(dialog);
  return { dialog, iframe, onEscape };
}

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  // Releases any scroll lock a test left behind.
  for (const dialog of created.splice(0)) dialog.remove();
  root.removeAttribute("style");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

describe("createOverlayDialog with modal dialogs", () => {
  beforeEach(installModalDialog);

  it("wraps the iframe in a labelled dialog styled through the CSSOM", () => {
    const { dialog, iframe } = setup();
    const element = dialog.element;
    expect(element.tagName).toBe("DIALOG");
    expect(element.getAttribute("aria-label")).toBe("Payment verification");
    expect(element.title).toBe("Payment verification");
    expect(element.contains(iframe)).toBe(true);
    expect(element.style.width).toBe("100%");
    // Not shown until opened.
    expect(element.open).toBe(false);
  });

  it("opens modally, locks scroll and moves focus into the iframe", () => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    const { dialog, iframe } = setup();
    const focus = vi.spyOn(iframe, "focus");
    dialog.open();
    expect(dialog.element.open).toBe(true);
    expect(root.style.getPropertyValue("overflow")).toBe("hidden");
    expect(focus).toHaveBeenCalledOnce();
  });

  it("restores scroll and the previously focused element on close", () => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    const { dialog } = setup();
    dialog.open();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    dialog.close();
    expect(dialog.element.open).toBe(false);
    expect(root.style.getPropertyValue("overflow")).toBe("");
    expect(document.activeElement).toBe(button);
  });

  it("opens only once and closes only once", () => {
    const { dialog } = setup();
    const show = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    dialog.open();
    dialog.open();
    expect(show).toHaveBeenCalledOnce();
    dialog.close();
    dialog.close();
    expect(root.style.getPropertyValue("overflow")).toBe("");
  });

  it("reports Escape (cancel) and still restores state when the browser closes the dialog itself", () => {
    const { dialog, onEscape } = setup();
    dialog.open();
    dialog.element.dispatchEvent(new Event("cancel"));
    expect(onEscape).toHaveBeenCalledOnce();
    dialog.element.removeAttribute("open");
    dialog.element.dispatchEvent(new Event("close"));
    expect(root.style.getPropertyValue("overflow")).toBe("");
  });

  it("removes the dialog and unlocks scroll, even while open", () => {
    const { dialog } = setup();
    dialog.open();
    dialog.remove();
    expect(document.querySelector("dialog")).toBeNull();
    expect(root.style.getPropertyValue("overflow")).toBe("");
  });

  it("does not focus an element that left the page", () => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    const focus = vi.spyOn(button, "focus");
    const { dialog } = setup();
    dialog.open();
    button.remove();
    dialog.close();
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("createOverlayDialog without showModal", () => {
  it("falls back to a fixed full-screen layer", () => {
    const { dialog } = setup();
    const element = dialog.element;
    expect(element.style.position).toBe("fixed");
    expect(element.style.display).toBe("none");
    dialog.open();
    expect(element.style.display).toBe("block");
    expect(root.style.getPropertyValue("overflow")).toBe("hidden");
    dialog.close();
    expect(element.style.display).toBe("none");
    expect(root.style.getPropertyValue("overflow")).toBe("");
  });
});

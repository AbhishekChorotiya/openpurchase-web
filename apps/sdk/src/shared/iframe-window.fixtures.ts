// Real jsdom windows for tests: a frame's window, and the one-window-per-iframe a browser keeps.
import { beforeEach, vi } from "vitest";

/** The window of a new iframe in the jsdom document. */
export function createFrameWindow(): Window {
  const iframe = document.body.appendChild(document.createElement("iframe"));
  const frameWindow = iframe.contentWindow;
  if (!frameWindow) throw new Error("jsdom iframe has no window");
  return frameWindow;
}

/**
 * jsdom swaps an iframe's window when the iframe navigates; a browser keeps one WindowProxy. For each test, an
 * iframe keeps the window it had when first read. `refuseLocation` makes that window refuse `location` as a
 * cross-origin one does.
 */
export function keepIframeWindows(): { refuseLocation(iframe: HTMLIFrameElement): void } {
  const windows = new WeakMap<HTMLIFrameElement, Window>();
  const refusing = new WeakSet<HTMLIFrameElement>();
  beforeEach(() => {
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockImplementation(function (
      this: HTMLIFrameElement,
    ) {
      const kept = windows.get(this);
      if (kept) return kept;
      const first = this.contentDocument?.defaultView;
      if (!first) return null;
      const proxy = new Proxy(first, {
        get: (target, property) => {
          if (property === "location" && refusing.has(this)) {
            throw new DOMException("blocked", "SecurityError");
          }
          const value: unknown = Reflect.get(target, property);
          return value;
        },
      });
      windows.set(this, proxy);
      return proxy;
    });
  });
  return {
    refuseLocation(iframe) {
      refusing.add(iframe);
    },
  };
}

// The merchant-facing secure field element (card or one split field): owns one element iframe at a time and relays its events.
import {
  type CardFieldChangeEvent,
  IntegrationError,
  type MountTarget,
  type SecureFieldElement,
  type SecureFieldType,
} from "@openpurchase/core/public";
import { createHostElementLink } from "../../shared/protocol/links.js";
import {
  type FrameElementOptions,
  parseElementOptions,
} from "../../shared/protocol/boot-params.js";
import {
  type CreateElementFrame,
  type ElementFrame,
  findMountTarget,
  newElementFrameId,
} from "../frames/create-element-frame.js";
import type { PresentationStore } from "../presentation/presentation-store.js";
import type { FocusRing, RingEntry } from "./focus-ring.js";
import type { ControllerLink } from "./controller-link.js";
import { createEmitter, type Emitter } from "./emitter.js";

export interface FieldElementDeps {
  readonly controller: ControllerLink;
  readonly controllerId: string;
  readonly createFrame: CreateElementFrame;
  readonly ring: FocusRing;
  readonly presentation: PresentationStore;
  /** Called once the element is destroyed, so the session can create another. */
  readonly onDestroyed: () => void;
}

// The frame an element currently shows, for `confirm({ paymentMethod: { cvc } })`; it changes on every mount.
const currentFrameIds = new WeakMap<object, () => string | undefined>();

/** The frame id of a mounted security code element created by this SDK. Throws for anything else. */
export function frameIdOf(element: object): string {
  const read = currentFrameIds.get(element);
  if (read === undefined) {
    throw new IntegrationError(
      "invalid_option",
      "confirm(): `paymentMethod.cvc` must be an element created by `elements.create('cardCvc', { brand })`.",
    );
  }
  const frameId = read();
  if (frameId === undefined) {
    throw new IntegrationError(
      "required_field_missing",
      "confirm(): mount the security code element first.",
    );
  }
  return frameId;
}

// The keys `update()` accepts; `brand` is fixed at creation.
const UPDATABLE_KEYS: readonly string[] = [
  "placeholder",
  "disabled",
  "autoAdvance",
  "showBrandIcon",
];

/** Throws `invalid_option` when `options` do not fit the element type: `brand` is for `cardCvc`, the icon for `card` and `cardNumber`. */
export function assertOptionFits(
  type: SecureFieldType,
  options: FrameElementOptions,
  caller: string,
): void {
  if (
    (options.brand !== undefined && type !== "cardCvc") ||
    (options.showBrandIcon !== undefined && type !== "card" && type !== "cardNumber")
  ) {
    throw new IntegrationError(
      "invalid_option",
      `${caller}: invalid options. \`brand\` is only for \`cardCvc\`, \`showBrandIcon\` only for \`card\` and \`cardNumber\`.`,
    );
  }
}

export function createFieldElement(
  type: SecureFieldType,
  initialOptions: FrameElementOptions,
  deps: FieldElementDeps,
): SecureFieldElement<CardFieldChangeEvent> {
  const { controller, controllerId, createFrame, ring, presentation, onDestroyed } = deps;
  const readyListeners = createEmitter<undefined>();
  const changeListeners = createEmitter<CardFieldChangeEvent>();
  // Replaced, never mutated: `start()` and the link compare it by reference to find an `update()` that came in between.
  let options = initialOptions;
  // What reaches the frame once linked; undefined before that and after the frame ended.
  let live: { link: ReturnType<typeof createHostElementLink>; frame: ElementFrame } | undefined;
  const isSavedCvc = type === "cardCvc" && options.brand !== undefined;
  let isDestroyed = false;
  // A `focus()` that came before the frame was linked; applied right after linking, dropped when the frame ends.
  let hasPendingFocus = false;
  let currentFrameId: string | undefined;
  // Ends the current frame, whether it is still being created or already linked.
  let teardown: (() => void) | undefined;
  const unmount = (): void => {
    teardown?.();
    teardown = undefined;
  };
  function on(type: "ready", listener: () => void): () => void;
  function on(type: "change", listener: (event: CardFieldChangeEvent) => void): () => void;
  function on(type: "ready" | "change", listener: (event: CardFieldChangeEvent) => void) {
    if (typeof listener !== "function") {
      throw new IntegrationError("invalid_option", "on(): the listener must be a function.");
    }
    // Wrapped per registration: the same function added twice is two listeners, each with its own unsubscribe.
    // A "ready" listener ignores its argument, so the shared signature is safe.
    return (
      (type === "ready" ? readyListeners : changeListeners) as Emitter<CardFieldChangeEvent>
    ).add((event) => {
      listener(event);
    });
  }
  const element = {
    mount(target: string | MountTarget) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "mount(): the element was destroyed.");
      }
      const node = findMountTarget(target);
      if (node === undefined) {
        throw new IntegrationError("mount_target_not_found", "mount(): the target was not found.");
      }
      unmount();
      void start(node);
    },
    unmount,
    update(patch: unknown) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "update(): the element was destroyed.");
      }
      const given =
        typeof patch === "object" && patch !== null && !Array.isArray(patch)
          ? Object.entries(patch)
          : undefined;
      if (given?.every(([key]) => UPDATABLE_KEYS.includes(key)) !== true) {
        throw new IntegrationError("invalid_option", "update(): invalid options.");
      }
      // A key set to `undefined` goes back to its default; the schema (exact optional) takes no `undefined`, so those are dropped before it checks the merged result.
      const next = parseElementOptions(
        Object.fromEntries(
          Object.entries<unknown>({ ...options, ...Object.fromEntries(given) }).filter(
            ([, value]) => value !== undefined,
          ),
        ),
      );
      if (next === undefined) {
        throw new IntegrationError("invalid_option", "update(): invalid options.");
      }
      assertOptionFits(type, next, "update()");
      options = next;
      if (options.disabled === true) {
        hasPendingFocus = false;
        // A disabled input is inert; the iframe must not keep the keyboard.
        live?.frame.blur();
      }
      sendOptions();
    },
    focus: focusFrame,
    blur() {
      live?.link.emit("element.blur", {});
      live?.frame.blur();
    },
    clear() {
      live?.link.emit("element.clear", {});
    },
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      unmount();
      readyListeners.clear();
      changeListeners.clear();
      onDestroyed();
    },
    on,
  };
  currentFrameIds.set(element, () => currentFrameId);
  return element;

  // A disabled input is inert, so focusing its iframe would only park the keyboard on nothing.
  function focusFrame(): void {
    if (isDestroyed || options.disabled === true) return;
    if (live === undefined) {
      hasPendingFocus = true;
      return;
    }
    live.frame.focus();
    live.link.emit("element.focus", {});
  }

  // The full effective options, never `brand`: the frame keeps the one it booted with.
  function sendOptions(): void {
    const wire = { ...options };
    delete wire.brand;
    live?.link.emit("element.options", wire);
  }

  // The controller must expect the frame before it exists; otherwise its sibling link is refused.
  async function start(target: Element): Promise<void> {
    const frameId = newElementFrameId();
    const abort = new AbortController();
    let frame: ElementFrame | undefined;
    let stopListening: (() => void) | undefined;
    let hasEnded = false;
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    const entry: RingEntry = {
      frameId,
      isSavedCvc,
      get isDisabled() {
        return options.disabled === true;
      },
      focus: () => undefined,
    };
    const end = (): void => {
      if (hasEnded) return;
      hasEnded = true;
      hasPendingFocus = false;
      abort.abort();
      stopListening?.();
      frame?.remove();
      ring.remove(frameId);
      if (currentFrameId === frameId) currentFrameId = undefined;
      controller.emit("frame.gone", { frameId });
    };
    teardown = end;
    currentFrameId = frameId;
    ring.add(entry);
    try {
      await controller.request("frame.expect", { frameId, elementType: type, isSavedCvc });
      if (isEnded()) return;
      // What the frame boots with; an `update()` after this is sent once the link is open.
      const bootOptions = options;
      const created = await createFrame({
        frameId,
        controllerId,
        elementType: type,
        options: bootOptions,
        locale: presentation.bootLocale(),
        target,
        signal: abort.signal,
      });
      if (isEnded()) {
        created.remove();
        return;
      }
      frame = created;
      const link = createHostElementLink(created.port);
      live = { link, frame: created };
      entry.focus = focusFrame;
      stopListening = linkElementFrame(link, frameId, created, options !== bootOptions);
      if (hasPendingFocus) {
        hasPendingFocus = false;
        focusFrame();
      }
    } catch {
      // No channel to report it: the element stays blank and confirm() then says to mount it.
      end();
    }
  }

  // Sends the element its presentation and relays what it reports; returns what stops all of it.
  function linkElementFrame(
    link: ReturnType<typeof createHostElementLink>,
    frameId: string,
    frame: ElementFrame,
    hasNewOptions: boolean,
  ): () => void {
    // Before any listener: the frame renders only after `element.configure`, and the store state can't change between.
    link.emit("element.configure", presentation.snapshot());
    // An `update()` made while the frame was loading is not in its boot options.
    if (hasNewOptions) sendOptions();
    const unsubscribe = [
      presentation.subscribe((changes) => {
        link.emit("element.update", changes);
      }),
      link.on("element.warnings", ({ warnings }) => {
        warnAll(warnings);
      }),
      link.on("element.ready", () => {
        readyListeners.emit(undefined);
      }),
      link.on("element.changed", (change) => {
        changeListeners.emit(change);
      }),
      link.on("element.advance", () => {
        ring.advanceFrom(frameId);
      }),
      link.on("element.resize", ({ height }) => {
        frame.resize(height);
      }),
    ];
    return () => {
      live = undefined;
      for (const off of unsubscribe) off();
      link.close();
    };
  }
}

function warnAll(warnings: readonly string[]): void {
  for (const warning of warnings) console.warn(`OpenPurchase: ${warning}`);
}

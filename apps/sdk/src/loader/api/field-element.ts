// The merchant-facing frame element (card, split card field, address or payment): owns one frame at a time and relays its events.
import {
  type CardFieldUpdateOptions,
  IntegrationError,
  type MountTarget,
  type OpElement,
} from "@openpurchase/core/public";
import {
  type CreateElementFrame,
  type ElementFrame,
  findMountTarget,
  newElementFrameId,
} from "../frames/create-element-frame.js";
import type { PresentationStore } from "../presentation/presentation-store.js";
import type { FocusRing, RingEntry } from "./focus-ring.js";
import type { ControllerLink } from "./controller-link.js";
import type { ElementKind, ElementWire } from "./element-kinds.js";
import { addListener, createEmitter, type Emitters } from "./emitter.js";
import { applyPatch } from "./option-patch.js";
import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";

export interface FieldElementDependencies {
  readonly controller: ControllerLink;
  readonly controllerId: string;
  readonly createFrame: CreateElementFrame;
  readonly ring: FocusRing;
  readonly presentation: PresentationStore;
  /** A security code field that belongs to a saved card. */
  readonly isSavedCvc: boolean;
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

interface FieldEvents<TChange> {
  readonly ready: undefined;
  readonly change: TChange;
}

interface FieldEvents<TChange> {
  readonly ready: undefined;
  readonly change: TChange;
}

interface LinkedFrame<TOptions extends object> {
  readonly wire: ElementWire<TOptions>;
  readonly frame: ElementFrame;
}

// What the element asks of its frames.
interface FrameSlot {
  readonly frameId: () => string | undefined;
  /** Ends the current frame and starts one at `target`. */
  readonly mount: (target: Element) => void;
  readonly unmount: () => void;
  /** The options changed: the linked frame gets them, and a now disabled one gives up the keyboard. */
  readonly sendOptions: () => void;
  readonly focus: () => void;
  readonly blur: () => void;
  readonly clear: () => void;
  readonly collapse: () => void;
  readonly strip: (hint: StripHint) => void;
}

// The payment element's `collapse()` is on every element built here; only its type exposes it.
export function createFieldElement<
  TOptions extends object,
  TChange,
  TUpdate = CardFieldUpdateOptions,
>(
  kind: ElementKind<TOptions, TChange>,
  initialOptions: TOptions,
  dependencies: FieldElementDependencies,
): OpElement<TChange, TUpdate> & { collapse(): void; strip(hint: StripHint): void } {
  const emitters: Emitters<FieldEvents<TChange>> = {
    ready: createEmitter<undefined>(),
    change: createEmitter<TChange>(),
  };
  // Replaced, never mutated: a mount and its link compare it by reference to find an `update()` that came in between.
  let options = initialOptions;
  let isDestroyed = false;
  const slot = createFrameSlot(kind, dependencies, emitters, () => options);
  // A "ready" listener takes no argument: a function with fewer parameters fits `(event: undefined) => void`.
  function on<K extends keyof FieldEvents<TChange>>(
    type: K,
    listener: (event: FieldEvents<TChange>[K]) => void,
  ): () => void {
    if (typeof listener !== "function") {
      throw new IntegrationError("invalid_option", "on(): the listener must be a function.");
    }
    // Wrapped per registration: the same function added twice is two listeners, each with its own unsubscribe.
    return addListener(emitters, type, listener);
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
      slot.mount(node);
    },
    unmount: slot.unmount,
    update(patch: unknown) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "update(): the element was destroyed.");
      }
      const { next } = applyPatch(options, patch, kind.updatable, kind.parse);
      options = next;
      slot.sendOptions();
    },
    focus() {
      if (!isDestroyed) slot.focus();
    },
    blur: slot.blur,
    clear: slot.clear,
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      slot.unmount();
      emitters.ready.clear();
      emitters.change.clear();
      dependencies.onDestroyed();
    },
    on,
    // Closes the open method; only the payment frame has one.
    collapse: slot.collapse,
    strip: slot.strip,
  };
  currentFrameIds.set(element, slot.frameId);
  return element;
}

// The frame side of one element: at most one frame at a time, a new one for every mount. It also holds what outlives a
// mount but only the frame reads (the strip's hint); the options and the element's own end stay with the element.
function createFrameSlot<TOptions extends object, TChange>(
  kind: ElementKind<TOptions, TChange>,
  dependencies: FieldElementDependencies,
  emitters: Emitters<FieldEvents<TChange>>,
  currentOptions: () => TOptions,
): FrameSlot {
  const { controller, controllerId, createFrame, ring, presentation, isSavedCvc } = dependencies;
  // What reaches the frame once linked; undefined before that and after the frame ended.
  let live: LinkedFrame<TOptions> | undefined;
  // A `focus()` that came before the frame was linked; applied right after linking. Dropped by `blur()`, a disabled
  // update and the end of the frame.
  let hasPendingFocus = false;
  let currentFrameId: string | undefined;
  // What the payment element's strip last told the payment frame; resent when the frame is linked again.
  let stripHint: StripHint | undefined;
  // Ends the current frame, whether it is still being created or already linked.
  let teardown: (() => void) | undefined;
  const unmount = (): void => {
    teardown?.();
    teardown = undefined;
  };

  // A disabled input is inert, so focusing its iframe would only park the keyboard on nothing.
  function focus(): void {
    if (isDisabled(currentOptions())) return;
    if (live === undefined) {
      hasPendingFocus = true;
      return;
    }
    const { frame, wire } = live;
    frame.focus(() => {
      wire.link.emit("element.restore_focus", {});
    });
    wire.link.emit("element.focus", {});
  }

  // The controller must expect the frame before it exists; otherwise its sibling link is refused.
  async function start(target: Element): Promise<void> {
    const frameId = newElementFrameId();
    const abort = new AbortController();
    let frame: ElementFrame | undefined;
    let stopListening: (() => void) | undefined;
    let hasEnded = false;
    const changes = createChangeReport(kind, emitters);
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    const entry: RingEntry = {
      frameId,
      isSavedCvc,
      get isDisabled() {
        return isDisabled(currentOptions());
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
    // Links `port` to the frame: its first document, or one that loaded again and knows only what its URL says.
    const attach = (port: MessagePort, isBootStale: boolean): void => {
      if (frame === undefined) return;
      stopListening?.();
      const wire = kind.connect(port, {
        change: changes.report,
        advance: () => {
          ring.advanceFrom(frameId);
        },
      });
      const linked = { wire, frame };
      live = linked;
      const unlink = linkElementFrame(linked, presentation, emitters, () => {
        if (isBootStale) wire.options(currentOptions());
        if (stripHint !== undefined) wire.strip?.(stripHint);
      });
      stopListening = () => {
        live = undefined;
        unlink();
      };
    };
    // The frame keeps its id, so the controller takes its new link in place of the old one.
    const reload = (answer: (() => MessagePort) | undefined, isFocused: boolean): void => {
      // A frame that is not answered again would stay blank: it ends, and its fields are empty all the same.
      if (answer === undefined) end();
      else attach(answer(), true);
      changes.takeBack();
      // A `change` listener may have unmounted the element.
      if (isFocused && !isEnded()) focus();
    };
    teardown = end;
    currentFrameId = frameId;
    ring.add(entry);
    try {
      await controller.request("frame.expect", { frameId, elementType: kind.type, isSavedCvc });
      if (isEnded()) return;
      // What the frame boots with; an `update()` after this is sent once the link is open.
      const bootOptions = currentOptions();
      const created = await createFrame({
        frameId,
        controllerId,
        elementType: kind.type,
        boot: kind.boot(bootOptions),
        locale: presentation.bootLocale(),
        target,
        signal: abort.signal,
        onReload: reload,
      });
      if (isEnded()) {
        created.remove();
        return;
      }
      frame = created;
      entry.focus = focus;
      // An `update()` made while the frame was loading is not in its boot options.
      attach(created.port, !kind.hasBootOptions || currentOptions() !== bootOptions);
      if (hasPendingFocus) {
        hasPendingFocus = false;
        focus();
      }
    } catch {
      // No channel to report it: the element stays blank and confirm() then says to mount it.
      end();
    }
  }

  return {
    frameId: () => currentFrameId,
    mount(target) {
      unmount();
      void start(target);
    },
    unmount,
    sendOptions() {
      const options = currentOptions();
      if (isDisabled(options)) {
        hasPendingFocus = false;
        // A disabled input is inert; the iframe must not keep the keyboard.
        live?.frame.blur();
      }
      live?.wire.options(options);
    },
    focus,
    blur() {
      hasPendingFocus = false;
      live?.wire.link.emit("element.blur", {});
      live?.frame.blur();
    },
    clear() {
      live?.wire.link.emit("element.clear", {});
    },
    collapse() {
      live?.wire.collapse?.();
    },
    strip(hint) {
      stripHint = hint;
      live?.wire.strip?.(hint);
    },
  };
}

// What `change` has told the merchant about one frame, so that a reload, which empties the fields, can take it back.
function createChangeReport<TOptions extends object, TChange>(
  kind: ElementKind<TOptions, TChange>,
  emitters: Emitters<FieldEvents<TChange>>,
): { readonly report: (change: TChange) => void; readonly takeBack: () => void } {
  let hasReported = false;
  return {
    report: (change) => {
      hasReported = true;
      emitters.change.emit(change);
    },
    takeBack: () => {
      if (!hasReported) return;
      hasReported = false;
      emitters.change.emit(kind.emptied());
    },
  };
}

// Sends the element its presentation and what it missed while loading, then relays what it reports; returns what stops it.
function linkElementFrame<TOptions extends object, TChange>(
  { wire, frame }: LinkedFrame<TOptions>,
  presentation: PresentationStore,
  emitters: Emitters<FieldEvents<TChange>>,
  sendMissed: () => void,
): () => void {
  const { link } = wire;
  // Before any listener: the frame renders only after `element.configure`, and the store state can't change between.
  link.emit("element.configure", presentation.snapshot());
  sendMissed();
  const unsubscribe = [
    presentation.subscribe((changes) => {
      link.emit("element.update", changes);
    }),
    link.on("element.warnings", ({ warnings }) => {
      warnAll(warnings);
    }),
    link.on("element.ready", () => {
      emitters.ready.emit(undefined);
    }),
    link.on("element.resize", ({ height }) => {
      frame.resize(height);
    }),
    ...wire.off,
  ];
  return () => {
    for (const off of unsubscribe) off();
    link.close();
  };
}

function warnAll(warnings: readonly string[]): void {
  for (const warning of warnings) console.warn(`OpenPurchase: ${warning}`);
}

// A disabled input is inert; the payment element has no `disabled` (its `readOnly` still takes focus).
const isDisabled = (options: object): boolean => "disabled" in options && options.disabled === true;

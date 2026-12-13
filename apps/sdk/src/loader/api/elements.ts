// Implements session.elements(): creates the elements, enforces the conflict rules and tears them down with the session.
import {
  type AddressElement,
  type AddressElementChangeEvent,
  type AddressElementUpdateOptions,
  type CardFieldChangeEvent,
  type CardFieldUpdateOptions,
  type Elements,
  type ElementsOptions,
  type ElementType,
  IntegrationError,
  type SecureFieldElement,
  type SecureFieldType,
} from "@openpurchase/core/public";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import { parsePresentation } from "../presentation/parse-presentation.js";
import type { PresentationStore } from "../presentation/presentation-store.js";
import type { ControllerLink } from "./controller-link.js";
import {
  type AddressOptions,
  addressKind,
  cardKind,
  ELEMENT_KINDS,
  type ElementKind,
  type Slot,
} from "./element-kinds.js";
import { createFieldElement } from "./field-element.js";
import { createFocusRing } from "./focus-ring.js";

export function createElements(deps: {
  controller: ControllerLink;
  controllerId: string;
  createFrame: CreateElementFrame;
  presentation: PresentationStore;
}): Elements & { destroy(): void; focusFrame(frameId: string): void } {
  const ring = createFocusRing();
  const slots = new Map<Slot, { destroy(): void }>();
  function create(type: "address", options: object): AddressElement;
  function create(
    type: SecureFieldType,
    options?: object,
  ): SecureFieldElement<CardFieldChangeEvent>;
  function create(type: ElementType, options?: object) {
    // A JS caller may pass anything.
    if (!Object.hasOwn(ELEMENT_KINDS, type)) {
      throw new IntegrationError("invalid_option", "elements.create(): unknown element type.");
    }
    return type === "address"
      ? build<AddressOptions, AddressElementChangeEvent, AddressElementUpdateOptions>(
          addressKind,
          options,
        )
      : build(cardKind(type), options);
  }
  return {
    update(options: ElementsOptions) {
      deps.presentation.update(parsePresentation(options, "elements.update()"));
    },
    create,
    focusFrame: (frameId) => {
      ring.focus(frameId);
    },
    destroy() {
      for (const element of [...slots.values()]) element.destroy();
    },
  };

  function build<
    TOptions extends { readonly disabled?: boolean },
    TChange,
    TUpdate = CardFieldUpdateOptions,
  >(
    kind: ElementKind<TOptions, TChange>,
    options: object | undefined,
  ): SecureFieldElement<TChange, TUpdate> {
    const frameOptions = kind.parse(options ?? {});
    if (frameOptions === undefined) {
      throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
    }
    const slot = kind.slot(frameOptions);
    // One new-card set: the combined element or the split fields, never both; a slot at most once.
    const isCardSetTaken =
      ELEMENT_KINDS[kind.type] === "newCard" &&
      slot !== "savedCvc" &&
      (kind.type === "card" ? hasNewCardSlot() : slots.has("card"));
    if (isCardSetTaken || slots.has(slot)) {
      throw new IntegrationError(
        "element_conflict",
        `elements.create(): this session already has ${
          slot === "savedCvc"
            ? "a saved-card security code element"
            : slot === "address"
              ? "an address element"
              : "that field or a conflicting card element"
        }. Destroy it first.`,
      );
    }
    const element = createFieldElement<TOptions, TChange, TUpdate>(kind, frameOptions, {
      ...deps,
      ring,
      isSavedCvc: slot === "savedCvc",
      onDestroyed: () => {
        slots.delete(slot);
      },
    });
    slots.set(slot, element);
    return element;
  }

  function hasNewCardSlot(): boolean {
    return [...slots.keys()].some((key) => key !== "savedCvc" && ELEMENT_KINDS[key] === "newCard");
  }
}

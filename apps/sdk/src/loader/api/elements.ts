// Implements session.elements(): creates the elements, enforces the conflict rules and tears them down with the session.
import {
  type ConfirmResult,
  type AddressElement,
  type AddressElementChangeEvent,
  type AddressElementUpdateOptions,
  type CardFieldChangeEvent,
  type CardFieldUpdateOptions,
  type Elements,
  type ElementsOptions,
  type ElementType,
  type AvailablePaymentMethod,
  type ExpressCheckoutElement,
  IntegrationError,
  type PaymentElement,
  type PaymentElementChangeEvent,
  type PaymentElementUpdateOptions,
  type FrameElement,
  type CardFieldType,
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
  isInCardSet,
  type PaymentOptions,
  paymentKind,
  type Slot,
} from "./element-kinds.js";
import { createFieldElement } from "./field-element.js";
import { createFocusRing } from "./focus-ring.js";
import type { StripHint } from "../../shared/protocol/messages/host-payment.js";
import type { WalletsExtension } from "./wallets-extension.js";

export function createElements(deps: {
  controller: ControllerLink;
  controllerId: string;
  createFrame: CreateElementFrame;
  presentation: PresentationStore;
  wallets: WalletsExtension;
  /** The payment's methods as the session mirror has them now. */
  paymentMethods: () => readonly AvailablePaymentMethod[];
  resumeHold: (holdId: string) => Promise<ConfirmResult>;
}): Elements & { destroy(): void; focusFrame(frameId: string): void } {
  const ring = createFocusRing();
  const slots = new Map<Slot, { destroy(): void }>();
  // What the wallet code needs to make a frame and hear its wallets.
  const walletParts = {
    controller: deps.controller,
    presentation: deps.presentation,
    controllerId: deps.controllerId,
    createFrame: deps.createFrame,
    resume: deps.resumeHold,
  };
  function create(type: "address", options: object): AddressElement;
  function create(type: "payment", options?: object): PaymentElement;
  function create(type: "expressCheckout", options?: object): ExpressCheckoutElement;
  function create(type: CardFieldType, options?: object): FrameElement<CardFieldChangeEvent>;
  function create(
    type: ElementType,
    options?: object,
  ): AddressElement | ExpressCheckoutElement | PaymentElement | FrameElement<CardFieldChangeEvent> {
    // A JS caller may pass anything.
    if (!Object.hasOwn(ELEMENT_KINDS, type)) {
      throw new IntegrationError("invalid_option", "elements.create(): unknown element type.");
    }
    if (type === "expressCheckout") return buildExpress(options);
    if (type === "payment") return buildPayment(options);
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

  function build<TOptions extends object, TChange, TUpdate = CardFieldUpdateOptions>(
    kind: ElementKind<TOptions, TChange>,
    options: object | undefined,
  ): FrameElement<TChange, TUpdate> & { collapse(): void; strip(hint: StripHint): void } {
    const frameOptions = kind.parse(options ?? {});
    if (frameOptions === undefined) {
      throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
    }
    const slot = kind.slot(frameOptions);
    claimSlot(kind.type, slot);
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

  // The wallet code owns the element; the slot rules are the same as for every other element.
  function buildExpress(options: object | undefined): ExpressCheckoutElement {
    claimSlot("expressCheckout", "expressCheckout");
    const element = deps.wallets.createExpress(
      {
        ...walletParts,
        onDestroyed: () => {
          slots.delete("expressCheckout");
        },
      },
      options,
    );
    slots.set("expressCheckout", element);
    return element;
  }

  // The payment element is the payment frame (the base, which claims the slot) and, when the payment offers a wallet, the strip above it; the slot holds the whole.
  function buildPayment(options: object | undefined): PaymentElement {
    const element = deps.wallets.createPayment(
      {
        ...walletParts,
        paymentMethods: deps.paymentMethods,
        createBase: (frameOptions) =>
          build<PaymentOptions, PaymentElementChangeEvent, PaymentElementUpdateOptions>(
            paymentKind,
            frameOptions,
          ),
      },
      options,
    );
    slots.set("payment", element);
    return element;
  }

  // One new-card set: the combined element, the split fields or the payment element, never two of them; a slot at most once.
  function claimSlot(type: ElementType, slot: Slot): void {
    const isCardSetTaken =
      slot !== "savedCvc" &&
      isInCardSet(ELEMENT_KINDS[type]) &&
      (type === "card" || type === "payment"
        ? hasNewCardSlot()
        : slots.has("card") || slots.has("payment"));
    if (isCardSetTaken || slots.has(slot)) {
      throw new IntegrationError(
        "element_conflict",
        `elements.create(): this session already has ${
          slot === "savedCvc"
            ? "a saved-card security code element"
            : slot === "address"
              ? "an address element"
              : slot === "expressCheckout"
                ? "an express checkout element"
                : "that field or a conflicting card or payment element"
        }. Destroy it first.`,
      );
    }
  }

  function hasNewCardSlot(): boolean {
    return [...slots.keys()].some((key) => key !== "savedCvc" && isInCardSet(ELEMENT_KINDS[key]));
  }
}

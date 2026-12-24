// Implements session.elements(): creates the elements, enforces the conflict rules and tears them down with the session.
import {
  type ConfirmResult,
  type AddressElement,
  type AddressElementChangeEvent,
  type AddressElementUpdateOptions,
  type CardFieldElement,
  type CardFieldUpdateOptions,
  type Elements,
  type ElementsOptions,
  type TokenizationElements,
  type ElementType,
  type AvailablePaymentMethod,
  type ExpressCheckoutElement,
  IntegrationError,
  type PaymentElement,
  type PaymentElementChangeEvent,
  type PaymentElementUpdateOptions,
  type OpElement,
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
import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import type { WalletsExtension } from "./wallets-extension.js";

// What `element_conflict` says the session already has; any other slot is a card field or the payment element.
const TAKEN_SLOTS: Readonly<Partial<Record<Slot, string>>> = {
  savedCvc: "a saved-card security code element",
  address: "an address element",
  expressCheckout: "an express checkout element",
};

interface PaymentParts {
  wallets: WalletsExtension;
  /** The payment's methods as the session mirror has them now. */
  paymentMethods: () => readonly AvailablePaymentMethod[];
  resumeHold: (holdId: string) => Promise<ConfirmResult>;
}

export function createElements(dependencies: {
  controller: ControllerLink;
  controllerId: string;
  createFrame: CreateElementFrame;
  presentation: PresentationStore;
  /** What the payment, express checkout and address elements need; only a payment session has them. */
  payment?: PaymentParts;
}): Elements & TokenizationElements & { destroy(): void; focusFrame(frameId: string): void } {
  const ring = createFocusRing();
  const slots = new Map<Slot, { destroy(): void }>();
  function create(type: "address", options: object): AddressElement;
  function create(type: "payment", options?: object): PaymentElement;
  function create(type: "expressCheckout", options?: object): ExpressCheckoutElement;
  function create(type: CardFieldType, options?: object): CardFieldElement;
  function create(
    type: ElementType,
    options?: object,
  ): AddressElement | ExpressCheckoutElement | PaymentElement | CardFieldElement {
    // A JS caller may pass anything, and a payment-method session has only the card elements.
    const unknownType = () =>
      new IntegrationError("invalid_option", "elements.create(): unknown element type.");
    if (!Object.hasOwn(ELEMENT_KINDS, type)) throw unknownType();
    if (type === "expressCheckout" || type === "payment" || type === "address") {
      const { payment } = dependencies;
      if (payment === undefined) throw unknownType();
      if (type === "expressCheckout") return buildExpress(payment, options);
      if (type === "payment") return buildPayment(payment, options);
      return build<AddressOptions, AddressElementChangeEvent, AddressElementUpdateOptions>(
        addressKind,
        options,
      );
    }
    // A saved-card security code belongs to a payment; a payment-method session has no saved cards.
    if (
      dependencies.payment === undefined &&
      type === "cardCvc" &&
      options !== undefined &&
      "brand" in options
    ) {
      throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
    }
    return build(cardKind(type), options);
  }
  return {
    update(options: ElementsOptions) {
      dependencies.presentation.update(parsePresentation(options, "elements.update()"));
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
  ): OpElement<TChange, TUpdate> & { collapse(): void; strip(hint: StripHint): void } {
    const frameOptions = kind.parse(options ?? {});
    if (frameOptions === undefined) {
      throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
    }
    const slot = kind.slot(frameOptions);
    claimSlot(kind.type, slot);
    const element = createFieldElement<TOptions, TChange, TUpdate>(kind, frameOptions, {
      ...dependencies,
      ring,
      isSavedCvc: slot === "savedCvc",
      onDestroyed: () => {
        slots.delete(slot);
      },
    });
    slots.set(slot, element);
    return element;
  }

  // What the wallet code needs to make a frame and hear its wallets.
  function walletParts({ resumeHold }: PaymentParts) {
    return {
      controller: dependencies.controller,
      presentation: dependencies.presentation,
      controllerId: dependencies.controllerId,
      createFrame: dependencies.createFrame,
      resume: resumeHold,
    };
  }

  // The wallet code owns the element; the slot rules are the same as for every other element.
  function buildExpress(
    payment: PaymentParts,
    options: object | undefined,
  ): ExpressCheckoutElement {
    claimSlot("expressCheckout", "expressCheckout");
    const element = payment.wallets.createExpress(
      {
        ...walletParts(payment),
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
  function buildPayment(payment: PaymentParts, options: object | undefined): PaymentElement {
    const element = payment.wallets.createPayment(
      {
        ...walletParts(payment),
        paymentMethods: payment.paymentMethods,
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
        `elements.create(): this session already has ${TAKEN_SLOTS[slot] ?? "that field or a conflicting card or payment element"}. Destroy it first.`,
      );
    }
  }

  function hasNewCardSlot(): boolean {
    return [...slots.keys()].some((key) => key !== "savedCvc" && isInCardSet(ELEMENT_KINDS[key]));
  }
}

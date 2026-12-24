// What differs between the card element frame, the address (form) frame and the payment frame so one lifecycle in field-element.ts drives them.
import type {
  AddressElementChangeEvent,
  CardFieldChangeEvent,
  ElementType,
  PaymentElementChangeEvent,
  CardFieldType,
} from "@openpurchase/core/public";
import type * as z from "zod/mini";

import {
  type FrameBootParams,
  type FrameElementOptions,
  parseElementOptions,
} from "../../shared/protocol/boot-params.js";
import type { ElementRuntime } from "../frames/create-element-frame.js";
import { createHostFormLink } from "../../shared/protocol/form-links.js";
import { createHostElementLink } from "../../shared/protocol/element-links.js";
import { createHostPaymentLink } from "../../shared/protocol/payment-links.js";
import { addressOptionsSchema } from "../../shared/protocol/messages/host/address-options.js";
import type {
  sharedElementToHostEvents,
  sharedHostToElementEvents,
} from "../../shared/protocol/messages/host/host-element.js";
import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import { paymentOptionsSchema } from "../../shared/protocol/messages/host/payment-options.js";

/** The card elements share one set (combined or split); the payment element is the other way to take a new card and cannot be combined with it; the address element and the express checkout element are independent of both. */
export const ELEMENT_KINDS = {
  card: "newCard",
  cardNumber: "newCard",
  cardExpiry: "newCard",
  cardCvc: "newCard",
  cardholderName: "newCard",
  address: "address",
  payment: "payment",
  expressCheckout: "wallet",
} as const satisfies Record<ElementType, "newCard" | "address" | "payment" | "wallet">;

/** Whether an element group is a way to take a new card, so it conflicts with the others of its set. */
export const isInCardSet = (group: (typeof ELEMENT_KINDS)[ElementType]): boolean =>
  group === "newCard" || group === "payment";

// The one security code field that belongs to a saved card sits outside every set.
export type Slot = ElementType | "savedCvc";

/** The part of a host link every frame kind has. */
interface FrameLink {
  emit<T extends keyof typeof sharedHostToElementEvents>(
    type: T,
    payload: z.input<(typeof sharedHostToElementEvents)[T]>,
  ): void;
  on<T extends keyof typeof sharedElementToHostEvents>(
    type: T,
    listener: (payload: z.output<(typeof sharedElementToHostEvents)[T]>) => void,
  ): () => void;
  close(): void;
}

export interface ElementWire<TOptions> {
  readonly link: FrameLink;
  /** Sends the full effective options. */
  options(options: TOptions): void;
  /** Stops what `connect` subscribed to. */
  readonly off: readonly (() => void)[];
  /** Closes the open method; only the payment frame has one. */
  collapse?(): void;
  /** Tells the frame about the wallet strip above it; only the payment frame has one. */
  strip?(hint: StripHint): void;
}

export interface ElementKind<TOptions extends object, TChange> {
  readonly type: ElementType;
  /** True when the URL fragment carries the options, so only a later change needs `element.options`. */
  readonly hasBootOptions: boolean;
  /** The keys `update()` accepts. */
  readonly updatable: readonly string[];
  /** Undefined when `options` do not fit the kind. */
  readonly parse: (options: unknown) => TOptions | undefined;
  slot(options: TOptions): Slot;
  /** What `change` reports for a frame whose typed values are gone. */
  emptied(): TChange;
  /** SECURITY: what goes in the page-readable URL fragment; never address data. */
  boot(options: TOptions): Pick<FrameBootParams, "elementType" | "options"> & {
    runtime: ElementRuntime;
  };
  connect(
    port: MessagePort,
    on: { change: (change: TChange) => void; advance: () => void },
  ): ElementWire<TOptions>;
}

const CARD_UPDATABLE = ["placeholder", "disabled", "autoAdvance", "showBrandIcon"];

const emptied = () => ({ complete: false, empty: true });

// `brand` is for `cardCvc`, the icon for `card` and `cardNumber`.
function cardOptionsFit(type: CardFieldType, options: FrameElementOptions): boolean {
  return (
    (options.brand === undefined || type === "cardCvc") &&
    (options.showBrandIcon === undefined || type === "card" || type === "cardNumber")
  );
}

export function cardKind(
  type: CardFieldType,
): ElementKind<FrameElementOptions, CardFieldChangeEvent> {
  return {
    type,
    hasBootOptions: true,
    updatable: CARD_UPDATABLE,
    parse(options) {
      const parsed = parseElementOptions(options);
      return parsed !== undefined && cardOptionsFit(type, parsed) ? parsed : undefined;
    },
    slot: (options) => (type === "cardCvc" && options.brand !== undefined ? "savedCvc" : type),
    emptied,
    boot: (options) => ({
      runtime: "element",
      elementType: type,
      ...(Object.keys(options).length > 0 && { options }),
    }),
    connect(port, on) {
      const link = createHostElementLink(port);
      return {
        link,
        // The full effective options, never `brand`: the frame keeps the one it booted with.
        options(options) {
          const wire = { ...options };
          delete wire.brand;
          link.emit("element.options", wire);
        },
        off: [link.on("element.changed", on.change), link.on("element.advance", on.advance)],
      };
    },
  };
}

// The options the schema accepts, or undefined.
export const parseWith =
  <TSchema extends z.ZodMiniType>(schema: TSchema) =>
  (options: unknown): z.output<TSchema> | undefined => {
    const result = schema.safeParse(options);
    return result.success ? result.data : undefined;
  };

export type AddressOptions = z.output<typeof addressOptionsSchema>;

export const addressKind: ElementKind<AddressOptions, AddressElementChangeEvent> = {
  type: "address",
  hasBootOptions: false,
  updatable: ["disabled", "defaultValues"],
  parse: parseWith(addressOptionsSchema),
  slot: () => "address",
  emptied,
  // SECURITY: the fragment is page-readable; `defaultValues` travel on the host link after the frame is up.
  boot: () => ({ runtime: "form" }),
  connect(port, on) {
    const link = createHostFormLink(port);
    return {
      link,
      options(options) {
        link.emit("element.options", options);
      },
      off: [link.on("address.changed", on.change)],
    };
  },
};

export type PaymentOptions = z.output<typeof paymentOptionsSchema>;

// The gate is the options schema the frame checks `element.options` against (the link needs it anyway, so it costs no extra bytes): known keys, enum values, arrays of strings, one object of strings. The frame reports what the payment's methods make of the contents.
export const paymentKind: ElementKind<PaymentOptions, PaymentElementChangeEvent> = {
  type: "payment",
  hasBootOptions: false,
  // Everything but `layout`, which is fixed at creation.
  updatable: Object.keys(paymentOptionsSchema.shape).filter((key) => key !== "layout"),
  parse: parseWith(paymentOptionsSchema),
  slot: () => "payment",
  emptied: () => ({ ...emptied(), selected: null, saveRequested: false }),
  // SECURITY: the fragment is page-readable; the options (`defaultValues`) travel on the host link after the frame is up.
  boot: () => ({ runtime: "payment" }),
  connect(port, on) {
    const link = createHostPaymentLink(port);
    return {
      link,
      options(options) {
        link.emit("element.options", options);
      },
      collapse() {
        link.emit("element.collapse", {});
      },
      strip(hint) {
        link.emit("element.strip", hint);
      },
      off: [link.on("payment.changed", on.change)],
    };
  },
};

// What differs between the card element frame and the address (form) frame, so one lifecycle in field-element.ts drives both.
import type {
  AddressElementChangeEvent,
  CardFieldChangeEvent,
  ElementType,
  SecureFieldType,
} from "@openpurchase/core/public";
import type * as z from "zod/mini";

import {
  type FrameBootParams,
  type FrameElementOptions,
  parseElementOptions,
} from "../../shared/protocol/boot-params.js";
import { createHostFormLink } from "../../shared/protocol/form-links.js";
import { createHostElementLink } from "../../shared/protocol/links.js";
import { addressOptionsSchema } from "../../shared/protocol/messages/address-options.js";
import type {
  sharedElementToHostEvents,
  sharedHostToElementEvents,
} from "../../shared/protocol/messages/host-element.js";

/** The card elements share one set (combined or split); the address element is independent of it. */
export const ELEMENT_KINDS = {
  card: "newCard",
  cardNumber: "newCard",
  cardExpiry: "newCard",
  cardCvc: "newCard",
  cardholderName: "newCard",
  address: "address",
} as const satisfies Record<ElementType, "newCard" | "address">;

// The one security code field that belongs to a saved card sits outside every set.
export type Slot = ElementType | "savedCvc";

/** The part of a host link both frame kinds have. */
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
}

export interface ElementKind<TOptions extends { readonly disabled?: boolean }, TChange> {
  readonly type: ElementType;
  /** True when the URL fragment carries the options, so only a later change needs `element.options`. */
  readonly bootCarriesOptions: boolean;
  /** The keys `update()` accepts. */
  readonly updatable: readonly string[];
  /** Undefined when `options` do not fit the kind. */
  parse(options: unknown): TOptions | undefined;
  slot(options: TOptions): Slot;
  /** SECURITY: what goes in the page-readable URL fragment; never address data. */
  boot(options: TOptions): Pick<FrameBootParams, "runtime" | "elementType" | "options">;
  connect(
    port: MessagePort,
    on: { change: (change: TChange) => void; advance: () => void },
  ): ElementWire<TOptions>;
}

const CARD_UPDATABLE = ["placeholder", "disabled", "autoAdvance", "showBrandIcon"];

// `brand` is for `cardCvc`, the icon for `card` and `cardNumber`.
function cardOptionsFit(type: SecureFieldType, options: FrameElementOptions): boolean {
  return (
    (options.brand === undefined || type === "cardCvc") &&
    (options.showBrandIcon === undefined || type === "card" || type === "cardNumber")
  );
}

export function cardKind(
  type: SecureFieldType,
): ElementKind<FrameElementOptions, CardFieldChangeEvent> {
  return {
    type,
    bootCarriesOptions: true,
    updatable: CARD_UPDATABLE,
    parse(options) {
      const parsed = parseElementOptions(options);
      return parsed !== undefined && cardOptionsFit(type, parsed) ? parsed : undefined;
    },
    slot: (options) => (type === "cardCvc" && options.brand !== undefined ? "savedCvc" : type),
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

export type AddressOptions = z.output<typeof addressOptionsSchema>;

export const addressKind: ElementKind<AddressOptions, AddressElementChangeEvent> = {
  type: "address",
  bootCarriesOptions: false,
  updatable: ["disabled", "defaultValues"],
  parse(options) {
    const result = addressOptionsSchema.safeParse(options);
    return result.success ? result.data : undefined;
  },
  slot: () => "address",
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

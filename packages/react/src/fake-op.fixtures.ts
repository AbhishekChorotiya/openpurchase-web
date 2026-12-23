// Typed fakes of the core public API: `satisfies` makes a core type change break these tests' build.
import type {
  AddressElement,
  AddressElementChangeEvent,
  AddressElementOptions,
  AvailablePaymentMethod,
  CardCvcOptions,
  CardElement,
  CardFieldChangeEvent,
  CardFieldElement,
  Elements,
  WalletApproveEvent,
  WalletCancelEvent,
  WalletClickEvent,
  WalletReadyEvent,
  FormErrors,
  FormField,
  FormSchema,
  MountTarget,
  OpenPurchase,
  PaymentMethodsChangeEvent,
  PaymentSession,
  PaymentSessionOptions,
  PaymentSessionSnapshot,
  ElementType,
  ExpressCheckoutElement,
  PaymentElement,
  PaymentElementChangeEvent,
  PaymentElementOptions,
  WalletOptions,
  SavedPaymentMethod,
  SessionState,
} from "@openpurchase/js";
import { IntegrationError } from "@openpurchase/js";
import { vi } from "vitest";

/** The change payload of any fake element; a test emits the one its element type has. */
type ChangeEvent = CardFieldChangeEvent | AddressElementChangeEvent | PaymentElementChangeEvent;

/** Creation options of any fake element type. */
type FakeOptions = CardCvcOptions | AddressElementOptions | PaymentElementOptions | WalletOptions;

/** A fake handle serves every element type, so one `create` fits all of `Elements.create`'s overloads. */
type FakeHandle = CardElement &
  CardFieldElement &
  AddressElement &
  PaymentElement &
  ExpressCheckoutElement;

/** What each event carries; `ready` carries the wallets (empty for a field element, which ignores it). */
interface Payloads {
  ready: WalletReadyEvent;
  change: ChangeEvent;
  approve: WalletApproveEvent;
  click: WalletClickEvent;
  cancel: WalletCancelEvent;
  walletapprove: WalletApproveEvent;
  walletclick: WalletClickEvent;
  walletcancel: WalletCancelEvent;
  walletsready: WalletReadyEvent;
}

type Events = { [K in keyof Payloads]: (event: Payloads[K]) => void };

/** The payload an `emit` without one sends. */
const DEFAULT_PAYLOADS: { [K in keyof Payloads]?: Payloads[K] } = { ready: { wallets: [] } };

interface FakeElement {
  readonly type: ElementType;
  readonly options: FakeOptions | undefined;
  readonly handle: FakeHandle;
  readonly mount: ReturnType<typeof vi.fn<(target: string | MountTarget) => void>>;
  readonly destroy: ReturnType<typeof vi.fn<() => void>>;
  readonly unsubscribe: ReturnType<typeof vi.fn<() => void>>;
  readonly update: ReturnType<typeof vi.fn<(options: object) => void>>;
  readonly focus: ReturnType<typeof vi.fn<() => void>>;
  readonly blur: ReturnType<typeof vi.fn<() => void>>;
  readonly clear: ReturnType<typeof vi.fn<() => void>>;
  emit(type: "ready", event?: WalletReadyEvent): void;
  emit(type: "change", event: ChangeEvent): void;
  emit(type: "approve" | "walletapprove", event: WalletApproveEvent): void;
  emit(type: "click" | "walletclick", event: WalletClickEvent): void;
  emit(type: "cancel" | "walletcancel", event: WalletCancelEvent): void;
  emit(type: "walletsready", event: WalletReadyEvent): void;
}

interface FakeSession {
  readonly session: PaymentSession;
  readonly elements: Elements;
  readonly created: FakeElement[];
  readonly create: ReturnType<
    typeof vi.fn<(type: ElementType, options?: FakeOptions) => FakeHandle>
  >;
  readonly update: ReturnType<typeof vi.fn<Elements["update"]>>;
  readonly elementsCall: ReturnType<typeof vi.fn<PaymentSession["elements"]>>;
  readonly destroy: ReturnType<typeof vi.fn<() => void>>;
  readonly confirm: ReturnType<typeof vi.fn<PaymentSession["confirm"]>>;
  readonly fetchFormSchema: ReturnType<typeof vi.fn<PaymentSession["fetchFormSchema"]>>;
  readonly validateForm: ReturnType<typeof vi.fn<PaymentSession["validateForm"]>>;
  readonly unsubscribeMethods: ReturnType<typeof vi.fn<() => void>>;
  /** Calls to the unsubscribe function `session.subscribe` returned. */
  readonly unsubscribeSnapshot: ReturnType<typeof vi.fn<() => void>>;
  state: SessionState;
  /** When set, `mount()` of every element this session creates throws it. */
  mountError: Error | undefined;
  setMethods(change: PaymentMethodsChangeEvent): void;
  /** Listeners `session.subscribe` has registered and not yet released. */
  listenerCount(): number;
  /** Sets `state` and publishes a new snapshot, as the real session does after any change. */
  setState(state: SessionState): void;
  /** Publishes a new snapshot with the current fields (a refresh with equal content included). */
  publish(): void;
  /** The next `fetchFormSchema` call stays pending until the returned handle settles it (a call after it is unaffected). */
  holdSchema(): { resolve(schema?: FormSchema): void; reject(error: Error): void };
}

const EMAIL_FIELD: FormField = {
  id: "email",
  kind: "email",
  required: true,
  label: "Email",
  autocomplete: "email",
  rules: [{ rule: "required" }, { rule: "email" }],
};

const COUNTRY_FIELD: FormField = {
  id: "billing.address.country",
  kind: "country",
  required: true,
  label: "Country",
  options: [
    { value: "US", label: "United States" },
    { value: "DE", label: "Germany" },
  ],
  autocomplete: "country",
  rules: [{ rule: "required" }],
};

const NAME_FIELDS: readonly FormField[] = [
  {
    id: "billing.address.first_name",
    kind: "name",
    required: true,
    label: "First name",
    autocomplete: "given-name",
    group: "name",
    rules: [{ rule: "required" }, { rule: "name" }],
  },
  {
    id: "billing.address.last_name",
    kind: "name",
    required: true,
    label: "Last name",
    autocomplete: "family-name",
    group: "name",
    rules: [{ rule: "required" }, { rule: "name" }],
  },
];

/** The P0 methods besides the card, with the fields the engine's method form shows: the card's billing fields, and a name for pay later. */
const METHOD_FIELDS: Readonly<Record<string, readonly FormField[]>> = {
  ideal: [EMAIL_FIELD, COUNTRY_FIELD],
  eps: [EMAIL_FIELD, COUNTRY_FIELD],
  przelewy24: [EMAIL_FIELD, COUNTRY_FIELD],
  klarna: [EMAIL_FIELD, ...NAME_FIELDS, COUNTRY_FIELD],
  afterpay_clearpay: [EMAIL_FIELD, ...NAME_FIELDS, COUNTRY_FIELD],
  paypal: [EMAIL_FIELD, COUNTRY_FIELD],
  ali_pay: [EMAIL_FIELD, COUNTRY_FIELD],
  knet: [EMAIL_FIELD, COUNTRY_FIELD],
  benefit: [EMAIL_FIELD, COUNTRY_FIELD],
};

/** The schema of a type: the card's billing form, a P0 method's form, or an empty form for any other listed type. */
function fakeSchemaOf(paymentMethodType: string): FormSchema {
  const isCard = paymentMethodType === "card";
  const fields = isCard
    ? [EMAIL_FIELD, COUNTRY_FIELD]
    : Object.hasOwn(METHOD_FIELDS, paymentMethodType)
      ? (METHOD_FIELDS[paymentMethodType] ?? [])
      : [];
  return {
    version: 1,
    paymentMethodType,
    requiresCardFields: isCard,
    complete: true,
    ...(fields.includes(COUNTRY_FIELD) && { dependsOnCountry: COUNTRY_FIELD.id }),
    fields,
  };
}

export const CARD_METHOD: AvailablePaymentMethod = {
  type: "card",
  category: "card",
  saveSupport: "yes",
  experience: ["sdk"],
};

function createFakeElement(
  type: ElementType,
  options: FakeOptions | undefined,
  onDestroy: () => void,
): FakeElement {
  const listeners: { [K in keyof Events]: Set<Events[K]> } = {
    ready: new Set(),
    change: new Set(),
    approve: new Set(),
    click: new Set(),
    cancel: new Set(),
    walletapprove: new Set(),
    walletclick: new Set(),
    walletcancel: new Set(),
    walletsready: new Set(),
  };
  const unsubscribe = vi.fn<() => void>();
  const mount = vi.fn<(target: string | MountTarget) => void>();
  const destroy = vi.fn<() => void>(onDestroy);
  const update = vi.fn<(options: object) => void>();
  const focus = vi.fn<() => void>();
  const blur = vi.fn<() => void>();
  const clear = vi.fn<() => void>();
  function on<K extends keyof Events>(eventType: K, listener: Events[K]): () => void {
    const set: Set<Events[K]> = listeners[eventType];
    set.add(listener);
    return () => {
      unsubscribe();
      set.delete(listener);
    };
  }
  const handle: FakeHandle = {
    mount,
    unmount: vi.fn<() => void>(),
    destroy,
    update,
    focus,
    blur,
    clear,
    collapse: vi.fn<() => void>(),
    on,
  };
  return {
    type,
    options,
    handle,
    mount,
    destroy,
    unsubscribe,
    update,
    focus,
    blur,
    clear,
    emit<K extends keyof Payloads>(eventType: K, event?: Payloads[K]) {
      const payload = event ?? DEFAULT_PAYLOADS[eventType];
      if (payload === undefined) throw new Error("emit() needs a payload for this event");
      for (const listener of listeners[eventType]) listener(payload);
    },
  };
}

interface SchemaHold {
  readonly promise: Promise<FormSchema | undefined>;
  resolve(schema?: FormSchema): void;
  reject(error: Error): void;
}

function createSchemaHold(): SchemaHold {
  const hold: { resolve?: SchemaHold["resolve"]; reject?: SchemaHold["reject"] } = {};
  const promise = new Promise<FormSchema | undefined>((resolve, reject) => {
    hold.resolve = resolve;
    hold.reject = reject;
  });
  return {
    promise,
    resolve: (schema) => hold.resolve?.(schema),
    reject: (error) => hold.reject?.(error),
  };
}

/** Where an element sits in the session; a saved card's security code (`brand` set) has its own. */
type Slot = ElementType | "savedCvc";

function slotOf(type: ElementType, options: FakeOptions | undefined): Slot {
  return type === "cardCvc" && options && "brand" in options ? "savedCvc" : type;
}

function createFakeSession(): FakeSession {
  const created: FakeElement[] = [];
  const changeListeners = new Set<(change: PaymentMethodsChangeEvent) => void>();
  const otherListeners = new Set<unknown>();
  const unsubscribeMethods = vi.fn<() => void>();
  const unsubscribeSnapshot = vi.fn<() => void>();
  const snapshotListeners = new Set<() => void>();
  const slots = new Set<Slot>();
  const schemaHolds: SchemaHold[] = [];
  const makeSnapshot = (): PaymentSessionSnapshot =>
    Object.freeze({
      id: fake.session.id,
      state: fake.state,
      payment: fake.session.payment,
      paymentMethods: fake.session.paymentMethods,
      savedPaymentMethods: fake.session.savedPaymentMethods,
    });
  let snapshot: PaymentSessionSnapshot | undefined;
  // Like the real emitter: in the order added; one added during the call waits, one removed during it is skipped.
  const publish = (): void => {
    snapshot = makeSnapshot();
    for (const listener of [...snapshotListeners]) if (snapshotListeners.has(listener)) listener();
  };
  const hasNewCardSlot = (): boolean =>
    [...slots].some(
      (slot) => slot !== "savedCvc" && slot !== "address" && slot !== "expressCheckout",
    );
  // The loader's rule: one new-card set (combined card, split fields or payment element), each slot at most once; address and a saved card's code are free.
  const create = vi.fn((type: ElementType, options?: FakeOptions) => {
    const slot = slotOf(type, options);
    const isCardSetTaken =
      slot !== "savedCvc" &&
      type !== "address" &&
      type !== "expressCheckout" &&
      (type === "card" || type === "payment"
        ? hasNewCardSlot()
        : slots.has("card") || slots.has("payment"));
    if (isCardSetTaken || slots.has(slot)) {
      throw new IntegrationError(
        "element_conflict",
        "elements.create(): this session already has a conflicting element. Destroy it first.",
      );
    }
    const element = createFakeElement(type, options, () => {
      slots.delete(slot);
    });
    slots.add(slot);
    element.mount.mockImplementation(() => {
      if (fake.mountError) throw fake.mountError;
    });
    created.push(element);
    return element.handle;
  });
  const update = vi.fn<Elements["update"]>();
  const elements: Elements = { create, update };
  const elementsCall = vi.fn<PaymentSession["elements"]>(() => elements);
  // Like the real session: destroying notifies subscribers once with state `destroyed`, then drops them.
  const destroy = vi.fn<() => void>(() => {
    slots.clear();
    fake.state = "destroyed";
    try {
      publish();
    } finally {
      snapshotListeners.clear();
    }
  });
  // Like the real session: a destroyed session or a type the payment does not list is an integration error, not an empty form.
  const assertUsable = (paymentMethodType: string): void => {
    if (fake.state === "destroyed") {
      throw new IntegrationError("session_destroyed", "The payment session was destroyed.");
    }
    if (!fake.session.paymentMethods.some((method) => method.type === paymentMethodType)) {
      throw new IntegrationError(
        "unknown_payment_method",
        "The payment does not list this method.",
      );
    }
  };
  const confirm = vi.fn<PaymentSession["confirm"]>();
  const fetchFormSchema = vi.fn<PaymentSession["fetchFormSchema"]>(async (paymentMethodType) => {
    assertUsable(paymentMethodType);
    const schema = fakeSchemaOf(paymentMethodType);
    const hold = schemaHolds.shift();
    return hold ? ((await hold.promise) ?? schema) : schema;
  });
  // A required field with no value is `field_required`; the fake checks nothing else.
  const validateForm = vi.fn<PaymentSession["validateForm"]>((paymentMethodType, values) =>
    Promise.resolve().then(() => {
      assertUsable(paymentMethodType);
      const errors: Record<string, FormErrors[string]> = {};
      for (const field of fakeSchemaOf(paymentMethodType).fields) {
        if (field.required && !values[field.id]) {
          errors[field.id] = { code: "field_required", message: "This field is required." };
        }
      }
      return errors;
    }),
  );
  const fake: FakeSession = {
    created,
    create,
    update,
    elementsCall,
    destroy,
    confirm,
    fetchFormSchema,
    validateForm,
    unsubscribeMethods,
    unsubscribeSnapshot,
    elements,
    state: "ready",
    mountError: undefined,
    session: {
      id: "pay_fake",
      get state() {
        return fake.state;
      },
      payment: { id: "pay_fake", status: "requires_payment_method", amount: 100, kind: "payment" },
      paymentMethods: [CARD_METHOD],
      savedPaymentMethods: NO_SAVED_METHODS,
      elements: elementsCall,
      confirm,
      handleNextAction: vi.fn(() => confirm()),
      fetchFormSchema,
      validateForm,
      refresh: vi.fn(() => Promise.resolve({})),
      // A plain function: React passes it unbound, like the real session's.
      // Wrapped per registration, like the real one: a function added twice is two listeners.
      subscribe(listener) {
        const registered = (): void => {
          listener();
        };
        snapshotListeners.add(registered);
        return () => {
          unsubscribeSnapshot();
          snapshotListeners.delete(registered);
        };
      },
      getSnapshot() {
        return (snapshot ??= makeSnapshot());
      },
      on(type: string, listener: unknown) {
        if (type !== "paymentmethodschange" || !isChangeListener(listener)) {
          otherListeners.add(listener);
          return () => otherListeners.delete(listener);
        }
        changeListeners.add(listener);
        return () => {
          unsubscribeMethods();
          changeListeners.delete(listener);
        };
      },
      destroy,
    } satisfies PaymentSession,
    setMethods(change) {
      Object.assign(fake.session, change);
      for (const listener of changeListeners) listener(change);
      publish();
    },
    setState(state) {
      fake.state = state;
      publish();
    },
    publish,
    holdSchema() {
      const hold = createSchemaHold();
      schemaHolds.push(hold);
      return {
        resolve: (schema) => {
          hold.resolve(schema);
        },
        reject: (error) => {
          hold.reject(error);
        },
      };
    },
    listenerCount: () => snapshotListeners.size,
  };
  return fake;
}

export interface FakeOp {
  readonly op: OpenPurchase;
  readonly init: ReturnType<typeof vi.fn<OpenPurchase["initPaymentSession"]>>;
  /** Every session `init` handed out, in order. */
  readonly sessions: FakeSession[];
  /** Calls `init` received, with the credential exposed for assertions. */
  readonly calls: PaymentSessionOptions[];
}

/** An `OpenPurchase` whose `initPaymentSession` resolves with a new fake session once `behavior` settles. */
const NO_SAVED_METHODS: readonly SavedPaymentMethod[] = [];

const isChangeListener = (value: unknown): value is (change: PaymentMethodsChangeEvent) => void =>
  typeof value === "function";

export function createFakeOp(
  behavior: (session: FakeSession, options: PaymentSessionOptions) => Promise<void> | void = () =>
    undefined,
): FakeOp {
  const sessions: FakeSession[] = [];
  const calls: PaymentSessionOptions[] = [];
  const init = vi.fn<OpenPurchase["initPaymentSession"]>(async (options) => {
    calls.push(options);
    const fake = createFakeSession();
    await behavior(fake, options);
    sessions.push(fake);
    return fake.session;
  });
  const op = {
    version: "0.0.0-test",
    initPaymentSession: init,
    initPaymentMethodSession: vi.fn(),
    retrievePayment: vi.fn(),
  } satisfies OpenPurchase;
  return { op, init, sessions, calls };
}

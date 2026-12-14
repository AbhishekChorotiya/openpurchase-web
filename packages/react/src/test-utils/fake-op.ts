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
  FormErrors,
  FormSchema,
  MountTarget,
  OpenPurchase,
  PaymentMethodsChange,
  PaymentSession,
  PaymentSessionOptions,
  PaymentSessionSnapshot,
  ElementType,
  PaymentElement,
  PaymentElementChangeEvent,
  PaymentElementOptions,
  SavedPaymentMethod,
  SessionState,
} from "@openpurchase/js";
import { vi } from "vitest";

/** The change payload of any fake element; a test emits the one its element type has. */
type ChangeEvent = CardFieldChangeEvent | AddressElementChangeEvent | PaymentElementChangeEvent;

/** Creation options of any fake element type. */
type FakeOptions = CardCvcOptions | AddressElementOptions | PaymentElementOptions;

/** A fake handle serves every element type, so one `create` fits all of `Elements.create`'s overloads. */
type FakeHandle = CardElement & CardFieldElement & AddressElement & PaymentElement;

interface Events {
  ready: () => void;
  change: (event: ChangeEvent) => void;
}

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
  emit(type: "ready"): void;
  emit(type: "change", event: ChangeEvent): void;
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
  readonly unsubscribeMethods: ReturnType<typeof vi.fn<() => void>>;
  /** Calls to the unsubscribe function `session.subscribe` returned. */
  readonly unsubscribeSnapshot: ReturnType<typeof vi.fn<() => void>>;
  state: SessionState;
  /** When set, `mount()` of every element this session creates throws it. */
  mountError: Error | undefined;
  setMethods(change: PaymentMethodsChange): void;
  /** Listeners `session.subscribe` has registered and not yet released. */
  listenerCount(): number;
  /** Sets `state` and publishes a new snapshot, as the real session does after any change. */
  setState(state: SessionState): void;
  /** Publishes a new snapshot with the current fields (a refresh with equal content included). */
  publish(): void;
}

/** A realistic card billing form: an email and a country, both required. */
const FAKE_FORM_SCHEMA: FormSchema = {
  version: 1,
  paymentMethodType: "card",
  requiresSecureCardFields: true,
  complete: true,
  dependsOnCountry: "billing.address.country",
  fields: [
    {
      id: "email",
      kind: "email",
      required: true,
      label: "Email",
      autocomplete: "email",
      rules: [{ rule: "required" }, { rule: "email" }],
    },
    {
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
    },
  ],
};

export const CARD_METHOD: AvailablePaymentMethod = {
  type: "card",
  category: "card",
  saveSupport: "yes",
  experience: ["sdk"],
};

function createFakeElement(type: ElementType, options: FakeOptions | undefined): FakeElement {
  const listeners: { [K in keyof Events]: Set<Events[K]> } = {
    ready: new Set(),
    change: new Set(),
  };
  const unsubscribe = vi.fn<() => void>();
  const mount = vi.fn<(target: string | MountTarget) => void>();
  const destroy = vi.fn<() => void>();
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
    emit(eventType: "ready" | "change", event?: ChangeEvent) {
      if (eventType === "ready") for (const listener of listeners.ready) listener();
      else if (event) for (const listener of listeners.change) listener(event);
    },
  };
}

function createFakeSession(): FakeSession {
  const created: FakeElement[] = [];
  const changeListeners = new Set<(change: PaymentMethodsChange) => void>();
  const otherListeners = new Set<unknown>();
  const unsubscribeMethods = vi.fn<() => void>();
  const unsubscribeSnapshot = vi.fn<() => void>();
  const snapshotListeners = new Set<() => void>();
  const makeSnapshot = (): PaymentSessionSnapshot =>
    Object.freeze({
      id: fake.session.id,
      state: fake.state,
      payment: fake.session.payment,
      paymentMethods: fake.session.paymentMethods,
      savedPaymentMethods: fake.session.savedPaymentMethods,
    });
  let snapshot: PaymentSessionSnapshot | undefined;
  const publish = (): void => {
    snapshot = makeSnapshot();
    for (const listener of [...snapshotListeners]) listener();
  };
  const create = vi.fn((type: ElementType, options?: FakeOptions) => {
    const element = createFakeElement(type, options);
    element.mount.mockImplementation(() => {
      if (fake.mountError) throw fake.mountError;
    });
    created.push(element);
    return element.handle;
  });
  const update = vi.fn<Elements["update"]>();
  const elements: Elements = { create, update };
  const elementsCall = vi.fn<PaymentSession["elements"]>(() => elements);
  // Like the real session: destroying notifies subscribers once with state `destroyed`.
  const destroy = vi.fn<() => void>(() => {
    fake.state = "destroyed";
    publish();
  });
  const confirm = vi.fn<PaymentSession["confirm"]>();
  const fake: FakeSession = {
    created,
    create,
    update,
    elementsCall,
    destroy,
    confirm,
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
      payment: {} as PaymentSession["payment"],
      paymentMethods: [CARD_METHOD],
      savedPaymentMethods: [] as readonly SavedPaymentMethod[],
      elements: elementsCall,
      confirm,
      getFormSchema: vi.fn<PaymentSession["getFormSchema"]>(() =>
        Promise.resolve(FAKE_FORM_SCHEMA),
      ),
      // A field with no value is `field_required`; the fake checks nothing else.
      validateForm: vi.fn<PaymentSession["validateForm"]>((...[, values]) =>
        Promise.resolve(
          Object.fromEntries(
            FAKE_FORM_SCHEMA.fields
              .filter((field) => field.required && !values[field.id])
              .map((field) => [
                field.id,
                { code: "field_required", message: "This field is required." },
              ]),
          ) as FormErrors,
        ),
      ),
      refresh: vi.fn(() => Promise.resolve({})),
      // A plain function: React passes it unbound, like the real session's.
      subscribe(listener) {
        snapshotListeners.add(listener);
        return () => {
          unsubscribeSnapshot();
          snapshotListeners.delete(listener);
        };
      },
      getSnapshot() {
        return (snapshot ??= makeSnapshot());
      },
      on(type: string, listener: unknown) {
        if (type !== "paymentmethodschange") {
          otherListeners.add(listener);
          return () => otherListeners.delete(listener);
        }
        const typed = listener as (change: PaymentMethodsChange) => void;
        changeListeners.add(typed);
        return () => {
          unsubscribeMethods();
          changeListeners.delete(typed);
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
    retrievePayment: vi.fn(),
  } satisfies OpenPurchase;
  return { op, init, sessions, calls };
}

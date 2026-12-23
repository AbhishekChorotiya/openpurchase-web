import { IntegrationError } from "@openpurchase/js";
import { describe, expect, it, vi } from "vitest";

import { CARD_METHOD, createFakeOp } from "./fake-op.fixtures.js";

async function newSession() {
  const fakeOp = createFakeOp();
  const session = await fakeOp.op.initPaymentSession({ clientSecret: "secret" });
  const fake = fakeOp.sessions[0];
  if (!fake) throw new Error("no session");
  return { session, fake };
}

function conflictOf(create: () => unknown): unknown {
  try {
    create();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("fake session snapshots", () => {
  it("publishes a new frozen object each time and keeps the old one", async () => {
    const { session, fake } = await newSession();
    const first = session.getSnapshot();
    const listener = vi.fn();
    session.subscribe(listener);
    fake.publish();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot()).not.toBe(first);
    expect(Object.isFrozen(session.getSnapshot())).toBe(true);
    expect(session.getSnapshot()).toBe(session.getSnapshot());
  });

  it("skips a listener removed during the call and defers one added during it", async () => {
    const { session, fake } = await newSession();
    const calls: string[] = [];
    const late = vi.fn(() => calls.push("late"));
    const removed = vi.fn(() => calls.push("removed"));
    let unsubscribeRemoved = (): void => undefined;
    session.subscribe(() => {
      calls.push("first");
      unsubscribeRemoved();
      session.subscribe(late);
    });
    unsubscribeRemoved = session.subscribe(removed);
    fake.publish();
    expect(calls).toEqual(["first"]);
    fake.publish();
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("notifies once on destroy, then drops every listener", async () => {
    const { session, fake } = await newSession();
    const listener = vi.fn();
    session.subscribe(listener);
    session.destroy();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().state).toBe("destroyed");
    expect(fake.listenerCount()).toBe(0);
  });
});

describe("fake elements", () => {
  it("allows one payment element and refuses a second or a card next to it", async () => {
    const { session } = await newSession();
    const elements = session.elements();
    const payment = elements.create("payment");
    expect(conflictOf(() => elements.create("payment"))).toMatchObject({
      code: "element_conflict",
    });
    expect(conflictOf(() => elements.create("card"))).toBeInstanceOf(IntegrationError);
    expect(conflictOf(() => elements.create("cardNumber"))).toBeInstanceOf(IntegrationError);
    payment.destroy();
    expect(conflictOf(() => elements.create("card"))).toBeUndefined();
  });

  it("frees the slot on destroy before the next create, as StrictMode needs", async () => {
    const { session } = await newSession();
    const elements = session.elements();
    elements.create("payment").destroy();
    expect(conflictOf(() => elements.create("payment"))).toBeUndefined();
  });

  it("lets the address element and a saved card's code coexist with the payment element", async () => {
    const { session } = await newSession();
    const elements = session.elements();
    elements.create("payment");
    expect(conflictOf(() => elements.create("address", { mode: "billing" }))).toBeUndefined();
    expect(conflictOf(() => elements.create("address", { mode: "billing" }))).toMatchObject({
      code: "element_conflict",
    });
    expect(conflictOf(() => elements.create("cardCvc", { brand: "visa" }))).toBeUndefined();
    expect(conflictOf(() => elements.create("cardCvc", { brand: "visa" }))).toMatchObject({
      code: "element_conflict",
    });
  });

  it("refuses the same split field twice and the combined card after a split field", async () => {
    const { session } = await newSession();
    const elements = session.elements();
    elements.create("cardNumber");
    expect(conflictOf(() => elements.create("cardNumber"))).toMatchObject({
      code: "element_conflict",
    });
    expect(conflictOf(() => elements.create("card"))).toMatchObject({ code: "element_conflict" });
    expect(conflictOf(() => elements.create("cardExpiry"))).toBeUndefined();
  });
});

describe("fake form schemas", () => {
  it("has a card schema with card fields and no values", async () => {
    const { session } = await newSession();
    const schema = await session.fetchFormSchema("card");
    expect(schema.requiresCardFields).toBe(true);
    expect(schema.fields.map((field) => field.id)).toEqual(["email", "billing.address.country"]);
  });

  it.each([
    "ideal",
    "eps",
    "przelewy24",
    "klarna",
    "afterpay_clearpay",
    "paypal",
    "ali_pay",
    "knet",
    "benefit",
  ])("has a method schema for %s", async (type) => {
    const { session, fake } = await newSession();
    fake.setMethods({
      savedPaymentMethods: [],
      paymentMethods: [
        CARD_METHOD,
        { type, category: "wallet", saveSupport: "no", experience: ["redirect"] },
      ],
    });
    const schema = await session.fetchFormSchema(type);
    expect(schema.paymentMethodType).toBe(type);
    expect(schema.requiresCardFields).toBe(false);
    expect(schema.fields.length).toBeGreaterThan(0);
    expect(await session.validateForm(type, {})).toHaveProperty("email.code", "field_required");
    expect(
      await session.validateForm(type, {
        email: "a@b.co",
        "billing.address.country": "US",
        "billing.address.first_name": "A",
        "billing.address.last_name": "B",
      }),
    ).toEqual({});
  });

  it("rejects an unlisted type and a destroyed session as the real session does", async () => {
    const { session } = await newSession();
    await expect(session.fetchFormSchema("klarna")).rejects.toMatchObject({
      code: "unknown_payment_method",
    });
    session.destroy();
    await expect(session.validateForm("card", {})).rejects.toMatchObject({
      code: "session_destroyed",
    });
  });

  it("holds the next schema call until it is settled", async () => {
    const { session, fake } = await newSession();
    const hold = fake.holdSchema();
    const held = session.fetchFormSchema("card");
    const free = await session.fetchFormSchema("card");
    expect(free.version).toBe(1);
    hold.resolve();
    expect((await held).paymentMethodType).toBe("card");
    const failing = fake.holdSchema();
    const rejected = session.fetchFormSchema("card");
    failing.reject(new Error("boom"));
    await expect(rejected).rejects.toThrow("boom");
  });
});

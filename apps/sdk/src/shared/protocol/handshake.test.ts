// Tests for the host-link and sibling-link handshakes (jsdom, for a real iframe).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import type { FrameBootParams } from "./boot-params.js";
import { PROTOCOL_VERSION } from "./envelope.js";
import {
  acceptHostLink,
  acceptSiblingLinks,
  acceptWalletLinks,
  connectFrame,
  connectToController,
  postWalletLink,
  watchFrameReload,
} from "./handshake.js";
import { stringMatching } from "../matchers.fixtures.js";

const sdkOrigin = "https://sdk.example";
const elementId = `el_${"a".repeat(16)}`;
const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "element",
  frameId: elementId,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
};

type MessageListener = (event: MessageEvent) => void;

interface FakeWindow {
  addEventListener(type: string, listener: MessageListener): void;
  removeEventListener(type: string, listener: MessageListener): void;
  parent: unknown;
}

function createFakeWindow() {
  const listeners = new Set<MessageListener>();
  const fakeWindow: FakeWindow = {
    addEventListener(type: string, listener: MessageListener) {
      listeners.add(listener);
    },
    removeEventListener(type: string, listener: MessageListener) {
      listeners.delete(listener);
    },
    parent: undefined,
  };
  return {
    target: fakeWindow,
    dispatch(event: {
      origin: string;
      source?: unknown;
      data?: unknown;
      ports?: readonly MessagePort[];
    }) {
      for (const listener of [...listeners]) listener(asEvent(event));
    },
    listenerCount: () => listeners.size,
  };
}

function asEvent(event: {
  origin: string;
  source?: unknown;
  data?: unknown;
  ports?: readonly MessagePort[];
}): MessageEvent {
  // jsdom's MessageEvent takes only a real Window or port as `source`, and the tests also send other values.
  const message = new MessageEvent("message", { origin: event.origin, data: event.data });
  Object.defineProperty(message, "source", { value: event.source ?? null });
  Object.defineProperty(message, "ports", { value: event.ports ?? [] });
  return message;
}

function createFakeFrame() {
  const iframe = document.body.appendChild(document.createElement("iframe"));
  const contentWindow = iframe.contentWindow;
  if (!contentWindow) throw new Error("jsdom iframe has no window");
  const postMessage = vi.spyOn(contentWindow, "postMessage").mockImplementation(() => undefined);
  return { iframe, contentWindow, postMessage };
}

function createFakePort() {
  const port = new MessageChannel().port1;
  const postMessage = vi.spyOn(port, "postMessage").mockImplementation(() => undefined);
  const close = vi.spyOn(port, "close").mockImplementation(() => undefined);
  return { port, postMessage, close };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connectFrame", () => {
  const hello = {
    protocol: PROTOCOL_VERSION,
    type: "frame.hello",
    frameId: boot.frameId,
    bootNonce: boot.bootNonce,
  };

  it("hands the port only to this frame, on the SDK origin, with the loader's nonce", async () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe, contentWindow, postMessage } = createFakeFrame();
    const linked = connectFrame(iframe, { frameOrigin: sdkOrigin, boot, signal: undefined });

    windowFake.dispatch({ origin: "https://evil.example", source: contentWindow, data: hello });
    windowFake.dispatch({ origin: sdkOrigin, source: {}, data: hello });
    windowFake.dispatch({
      origin: sdkOrigin,
      source: contentWindow,
      data: { ...hello, bootNonce: "d".repeat(32) },
    });
    windowFake.dispatch({
      origin: sdkOrigin,
      source: contentWindow,
      data: { ...hello, frameId: `el_${"f".repeat(16)}` },
    });
    expect(postMessage).not.toHaveBeenCalled();

    windowFake.dispatch({ origin: sdkOrigin, source: contentWindow, data: hello });
    await expect(linked).resolves.toBeInstanceOf(MessagePort);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0]).toEqual([
      { protocol: PROTOCOL_VERSION, type: "frame.init", frameId: boot.frameId },
      sdkOrigin,
      [expect.any(MessagePort)],
    ]);
    expect(windowFake.listenerCount()).toBe(0);
    (await linked).close();
  });

  it("ignores a hello while the iframe has no content window", () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe } = createFakeFrame();
    iframe.remove();
    const linked = connectFrame(iframe, { frameOrigin: sdkOrigin, boot, signal: undefined });
    windowFake.dispatch({ origin: sdkOrigin, source: null, data: hello });
    expect(windowFake.listenerCount()).toBe(1);
    controllerAbortNoop(linked);
  });

  it("times out when the frame never says hello", async () => {
    vi.useFakeTimers();
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe } = createFakeFrame();
    const linked = connectFrame(iframe, { frameOrigin: sdkOrigin, boot, signal: undefined });
    const assertion = expect(linked).rejects.toMatchObject({
      name: "HandshakeError",
      code: "frame_handshake_timeout",
    });
    vi.advanceTimersByTime(30_000);
    await assertion;
    expect(windowFake.listenerCount()).toBe(0);
  });

  it("rejects with the abort reason and unhooks", async () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe } = createFakeFrame();
    const controller = new AbortController();
    const linked = connectFrame(iframe, {
      frameOrigin: sdkOrigin,
      boot,
      signal: controller.signal,
    });
    controller.abort(new Error("destroyed"));
    await expect(linked).rejects.toThrow("destroyed");
    expect(windowFake.listenerCount()).toBe(0);
  });

  // A frame the merchant moves in the DOM loads again and says the same hello: same iframe, same URL.
  function connected() {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe, contentWindow, postMessage } = createFakeFrame();
    const abort = new AbortController();
    const answers: ((() => MessagePort) | undefined)[] = [];
    const linked = connectFrame(iframe, {
      frameOrigin: sdkOrigin,
      boot,
      signal: abort.signal,
      onReload: (answer) => answers.push(answer),
    });
    const say = (data: unknown = hello, origin = sdkOrigin, source: unknown = contentWindow) => {
      windowFake.dispatch({ origin, source, data });
    };
    say();
    return { windowFake, iframe, postMessage, abort, answers, linked, say };
  }

  it("reports each later hello of the same frame and answers it with a new port only when asked", async () => {
    const { postMessage, answers, linked, say, abort } = connected();
    const first = await linked;

    say(hello, "https://evil.example");
    say(hello, sdkOrigin, {});
    say({ ...hello, bootNonce: "d".repeat(32) });
    say({ ...hello, frameId: `el_${"f".repeat(16)}` });
    expect(answers).toHaveLength(0);

    say();
    // Nothing is posted before the caller asks: a session may have to hear of the frame first.
    expect(answers).toHaveLength(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    const second = answers[0]?.();
    expect(second).toBeInstanceOf(MessagePort);
    expect(second).not.toBe(first);
    expect(postMessage.mock.calls[1]).toEqual([
      { protocol: PROTOCOL_VERSION, type: "frame.init", frameId: boot.frameId },
      sdkOrigin,
      [expect.any(MessagePort)],
    ]);
    // Two reloads in a row.
    say();
    expect(answers).toHaveLength(2);
    expect(answers[1]?.()).toBeInstanceOf(MessagePort);
    first.close();
    abort.abort();
  });

  it("stops listening when aborted, so a destroyed or unmounted element answers no frame", async () => {
    const { windowFake, answers, linked, say, abort } = connected();
    (await linked).close();
    abort.abort();
    say();
    expect(answers).toHaveLength(0);
    expect(windowFake.listenerCount()).toBe(0);
  });

  it("answers 20 reloads, reports the next one without an answer and hears no more", async () => {
    const { windowFake, postMessage, answers, linked, say } = connected();
    (await linked).close();
    for (let reload = 0; reload < 20; reload += 1) say();
    expect(answers.filter((answer) => answer !== undefined)).toHaveLength(20);
    for (let reload = 0; reload < 20; reload += 1) say();
    expect(answers).toHaveLength(21);
    expect(answers[20]).toBeUndefined();
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(windowFake.listenerCount()).toBe(0);
  });
});

function controllerAbortNoop(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

describe("acceptHostLink", () => {
  it("rejects when the frame is not embedded", async () => {
    const windowFake = createFakeWindow();
    windowFake.target.parent = windowFake.target;
    vi.stubGlobal("window", windowFake.target);
    vi.stubGlobal("location", {});
    await expect(acceptHostLink(boot)).rejects.toThrow("security.host_origin_mismatch");
  });

  it("rejects when the real embedder origin differs from the claimed one", async () => {
    const windowFake = createFakeWindow();
    windowFake.target.parent = { postMessage: vi.fn() };
    vi.stubGlobal("window", windowFake.target);
    vi.stubGlobal("location", { ancestorOrigins: ["https://attacker.example"] });
    await expect(acceptHostLink(boot)).rejects.toThrow("security.host_origin_mismatch");
  });

  it("says hello to the host origin and takes frame.init only from the parent", async () => {
    const windowFake = createFakeWindow();
    const parentPost = vi.fn<(data: unknown, origin: string) => void>();
    const parent = { postMessage: parentPost };
    windowFake.target.parent = parent;
    vi.stubGlobal("window", windowFake.target);
    vi.stubGlobal("location", { ancestorOrigins: [boot.hostOrigin] });

    const linked = acceptHostLink(boot);
    expect(parentPost).toHaveBeenCalledTimes(1);
    const [helloCall] = parentPost.mock.calls;
    expect(helloCall?.[0]).toEqual({
      protocol: PROTOCOL_VERSION,
      type: "frame.hello",
      frameId: boot.frameId,
      bootNonce: boot.bootNonce,
    });
    expect(helloCall?.[1]).toBe(boot.hostOrigin);

    const { port1, port2 } = new MessageChannel();
    const init = { protocol: PROTOCOL_VERSION, type: "frame.init", frameId: boot.frameId };
    windowFake.dispatch({
      origin: "https://evil.example",
      source: parent,
      data: init,
      ports: [port1],
    });
    windowFake.dispatch({ origin: boot.hostOrigin, source: {}, data: init, ports: [port1] });
    windowFake.dispatch({ origin: boot.hostOrigin, source: parent, data: init });
    expect(windowFake.listenerCount()).toBe(1);

    windowFake.dispatch({ origin: boot.hostOrigin, source: parent, data: init, ports: [port1] });
    await expect(linked).resolves.toBe(port1);
    expect(windowFake.listenerCount()).toBe(0);
    port1.close();
    port2.close();
  });
});

describe("acceptSiblingLinks", () => {
  const pageBoot: FrameBootParams = { ...boot, runtime: "google-pay" };
  const hello = {
    protocol: PROTOCOL_VERSION,
    type: "link.hello",
    frameId: elementId,
    controllerId: pageBoot.controllerId,
    linkNonce: "n1",
  };

  function createController() {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const links: { frameId: string; port: MessagePort }[] = [];
    const accepted = acceptSiblingLinks(pageBoot, {
      sdkOrigin,
      isExpected: (frameId) => frameId === elementId,
      onLink: (link) => links.push(link),
    });
    return { windowFake, links, accepted };
  }

  it("links an announced frame and answers link.ready; retries and reloads behave", () => {
    const { windowFake, links } = createController();

    const wrongOrigin = createFakePort();
    windowFake.dispatch({ origin: "https://evil.example", data: hello, ports: [wrongOrigin.port] });
    expect(links).toHaveLength(0);
    expect(wrongOrigin.close).not.toHaveBeenCalled();

    const first = createFakePort();
    windowFake.dispatch({ origin: sdkOrigin, data: hello, ports: [first.port] });
    expect(links).toEqual([{ frameId: elementId, port: first.port }]);
    expect(first.postMessage).toHaveBeenCalledWith({
      protocol: PROTOCOL_VERSION,
      type: "link.ready",
      linkNonce: "n1",
    });

    const retry = createFakePort();
    windowFake.dispatch({ origin: sdkOrigin, data: hello, ports: [retry.port] });
    expect(retry.close).toHaveBeenCalled();
    expect(links).toHaveLength(1);

    const reloaded = createFakePort();
    windowFake.dispatch({
      origin: sdkOrigin,
      data: { ...hello, linkNonce: "n2" },
      ports: [reloaded.port],
    });
    expect(links).toHaveLength(2);
    expect(reloaded.postMessage).toHaveBeenCalledWith({
      protocol: PROTOCOL_VERSION,
      type: "link.ready",
      linkNonce: "n2",
    });
  });

  it("keeps a nonce for each wallet page of a frame, and forgets them all with the frame", () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const links: { frameId: string; wallet: string | undefined }[] = [];
    const isExpected = vi.fn((frameId: string, wallet: string | undefined) => {
      return frameId === elementId && wallet !== undefined;
    });
    const accepted = acceptSiblingLinks(pageBoot, {
      sdkOrigin,
      isExpected,
      onLink: ({ frameId, wallet }) => links.push({ frameId, wallet }),
    });
    const send = (wallet: string) => {
      const fake = createFakePort();
      windowFake.dispatch({ origin: sdkOrigin, data: { ...hello, wallet }, ports: [fake.port] });
      return fake;
    };
    send("google_pay");
    send("apple_pay");
    expect(links).toEqual([
      { frameId: elementId, wallet: "google_pay" },
      { frameId: elementId, wallet: "apple_pay" },
    ]);
    expect(isExpected).toHaveBeenCalledWith(elementId, "apple_pay");
    // The same nonce again for a wallet that linked is a retry.
    expect(send("google_pay").close).toHaveBeenCalled();
    expect(links).toHaveLength(2);
    accepted.forget(elementId);
    send("google_pay");
    send("apple_pay");
    expect(links).toHaveLength(4);
  });

  it("closes the retry of an accepted hello without asking again whether the frame is expected", () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    // As an overlay or a wallet page: expected only while it has no link.
    let isLinked = false;
    const isExpected = vi.fn(() => !isLinked);
    acceptSiblingLinks(pageBoot, {
      sdkOrigin,
      isExpected,
      onLink: () => {
        isLinked = true;
      },
    });
    const send = (linkNonce: string) => {
      const fake = createFakePort();
      windowFake.dispatch({ origin: sdkOrigin, data: { ...hello, linkNonce }, ports: [fake.port] });
      return fake;
    };
    send("n1");
    expect(send("n1").close).toHaveBeenCalled();
    expect(isExpected).toHaveBeenCalledTimes(1);
    // Another hello than the accepted one is judged.
    expect(send("n2").close).toHaveBeenCalled();
    expect(isExpected).toHaveBeenCalledTimes(2);
  });

  it("closes the port of wrong controllers and unannounced frames", () => {
    const { windowFake, links } = createController();

    const wrongController = createFakePort();
    windowFake.dispatch({
      origin: sdkOrigin,
      data: { ...hello, controllerId: `ctl_${"0".repeat(16)}` },
      ports: [wrongController.port],
    });
    expect(wrongController.close).toHaveBeenCalled();

    const unannounced = createFakePort();
    windowFake.dispatch({
      origin: sdkOrigin,
      data: { ...hello, frameId: `el_${"9".repeat(16)}` },
      ports: [unannounced.port],
    });
    expect(unannounced.close).toHaveBeenCalled();
    expect(links).toHaveLength(0);
  });

  it("accepts the same nonce again after forget(frameId)", () => {
    const { windowFake, links, accepted } = createController();

    const first = createFakePort();
    windowFake.dispatch({ origin: sdkOrigin, data: hello, ports: [first.port] });
    expect(links).toHaveLength(1);

    accepted.forget(elementId);
    const second = createFakePort();
    windowFake.dispatch({ origin: sdkOrigin, data: hello, ports: [second.port] });
    expect(links).toHaveLength(2);
  });
});

describe("connectToController", () => {
  const linkNonceOf = (call: unknown[] | undefined) =>
    z.parse(z.object({ linkNonce: z.string() }), call?.[0]).linkNonce;

  function setup() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const windowFake = createFakeWindow();
    const postMessage =
      vi.fn<(data: unknown, origin: string, transfer?: readonly MessagePort[]) => void>();
    windowFake.target.parent = { [`op-ctl-${boot.controllerId}`]: { postMessage } };
    vi.stubGlobal("window", windowFake.target);
    return { postMessage };
  }

  it("says hello to the named controller frame and retries with doubling delays up to the cap", () => {
    const { postMessage } = setup();
    const linked = connectToController(boot, { sdkOrigin });
    linked.catch(() => undefined);
    expect(postMessage).toHaveBeenCalledTimes(1);
    const [first] = postMessage.mock.calls;
    expect(first?.[0]).toEqual({
      protocol: PROTOCOL_VERSION,
      type: "link.hello",
      frameId: boot.frameId,
      controllerId: boot.controllerId,
      linkNonce: stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(first?.[1]).toBe(sdkOrigin);
    expect(first?.[2]).toHaveLength(1);

    // Delays after each attempt: 50, 100, 200, 400, 800, then capped at 1000.
    const expectCallsAfter = (ms: number, calls: number) => {
      vi.advanceTimersByTime(ms);
      expect(postMessage).toHaveBeenCalledTimes(calls);
    };
    expectCallsAfter(49, 1);
    expectCallsAfter(1, 2);
    expectCallsAfter(99, 2);
    expectCallsAfter(1, 3);
    expectCallsAfter(200, 4);
    expectCallsAfter(400, 5);
    expectCallsAfter(800, 6);
    expectCallsAfter(999, 6);
    expectCallsAfter(1, 7);
    expectCallsAfter(1000, 8);
    // Every attempt reuses the same nonce.
    expect(new Set(postMessage.mock.calls.map((c) => linkNonceOf(c))).size).toBe(1);
  });

  it("resolves with the port whose link.ready echoes the nonce and ignores a wrong nonce", async () => {
    const { postMessage } = setup();
    const linked = connectToController(boot, { sdkOrigin });
    vi.advanceTimersByTime(50);
    expect(postMessage).toHaveBeenCalledTimes(2);
    const nonce = linkNonceOf(postMessage.mock.calls[0]);
    const [peerOfFirst, peerOfSecond] = postMessage.mock.calls.map((c) => c[2]?.[0]);
    let isSettled = false;
    linked.then(() => (isSettled = true)).catch(() => undefined);

    peerOfFirst?.postMessage({ protocol: PROTOCOL_VERSION, type: "link.ready", linkNonce: "bad" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(isSettled).toBe(false);

    peerOfSecond?.postMessage({ protocol: PROTOCOL_VERSION, type: "link.ready", linkNonce: nonce });
    const port = await linked;
    expect(port).toBeInstanceOf(MessagePort);
    const callsAtLink = postMessage.mock.calls.length;
    vi.advanceTimersByTime(5000);
    expect(postMessage).toHaveBeenCalledTimes(callsAtLink);
    port.close();
    peerOfFirst?.close();
    peerOfSecond?.close();
  });

  it("rejects with sibling_link_timeout when no link.ready arrives and stops retrying", async () => {
    const { postMessage } = setup();
    const linked = connectToController(boot, { sdkOrigin });
    const assertion = expect(linked).rejects.toMatchObject({
      name: "HandshakeError",
      code: "sibling_link_timeout",
    });
    vi.advanceTimersByTime(10_000);
    await assertion;
    const calls = postMessage.mock.calls.length;
    vi.advanceTimersByTime(5000);
    expect(postMessage).toHaveBeenCalledTimes(calls);
  });
});

describe("acceptWalletLinks", () => {
  const pageBoot: FrameBootParams = { ...boot, runtime: "google-pay" };
  const message = { protocol: PROTOCOL_VERSION, type: "wallet.link", frameId: elementId };
  const parent = {};

  function createPage(isExpected: (frameId: string) => boolean = () => true) {
    const windowFake = createFakeWindow();
    windowFake.target.parent = parent;
    vi.stubGlobal("window", windowFake.target);
    const links: { frameId: string; port: MessagePort }[] = [];
    acceptWalletLinks(pageBoot, { isExpected, onLink: (link) => links.push(link) });
    return { windowFake, links };
  }
  const from = (origin: string, source: unknown, data: unknown) => ({
    origin,
    source,
    data,
    ...createFakePort(),
  });

  it("links an announced wallet page from the parent window on the host origin", () => {
    const { windowFake, links } = createPage((frameId) => frameId === elementId);
    const hello = from(boot.hostOrigin, parent, message);
    windowFake.dispatch({ ...hello, ports: [hello.port] });
    expect(links).toEqual([{ frameId: elementId, port: hello.port }]);
    expect(hello.close).not.toHaveBeenCalled();
  });

  it("ignores another origin, another source and a malformed message", () => {
    const { windowFake, links } = createPage();
    for (const bad of [
      from("https://evil.example", parent, message),
      from(boot.hostOrigin, {}, message),
      from(boot.hostOrigin, parent, { ...message, type: "link.hello" }),
      from(boot.hostOrigin, parent, { ...message, frameId: 7 }),
    ]) {
      windowFake.dispatch({ ...bad, ports: [bad.port] });
    }
    expect(links).toHaveLength(0);
  });

  it("closes the port of a frame that was not announced, or has a link already", () => {
    const { windowFake, links } = createPage(() => false);
    const hello = from(boot.hostOrigin, parent, message);
    windowFake.dispatch({ ...hello, ports: [hello.port] });
    expect(hello.close).toHaveBeenCalledOnce();
    expect(links).toHaveLength(0);
  });
});

describe("a wallet page frame", () => {
  const walletOrigin = "https://wallet.example";
  const walletBoot: FrameBootParams = { ...boot, runtime: "google-pay", hostOrigin: sdkOrigin };
  const hello = {
    protocol: PROTOCOL_VERSION,
    type: "frame.hello",
    frameId: walletBoot.frameId,
    bootNonce: walletBoot.bootNonce,
  };

  it("takes the page's hello only from the wallet origin and answers it there", async () => {
    const windowFake = createFakeWindow();
    vi.stubGlobal("window", windowFake.target);
    const { iframe, contentWindow, postMessage } = createFakeFrame();
    const linked = connectFrame(iframe, {
      frameOrigin: walletOrigin,
      boot: walletBoot,
      signal: undefined,
    });
    // Not even the SDK origin may answer for the wallet page.
    windowFake.dispatch({ origin: sdkOrigin, source: contentWindow, data: hello });
    windowFake.dispatch({ origin: "https://evil.example", source: contentWindow, data: hello });
    expect(postMessage).not.toHaveBeenCalled();
    windowFake.dispatch({ origin: walletOrigin, source: contentWindow, data: hello });
    (await linked).close();
    expect(postMessage.mock.calls[0]?.[1]).toBe(walletOrigin);
  });

  it("hands link C over with an exact target origin, the frame id and nothing else", () => {
    const { contentWindow, postMessage } = createFakeFrame();
    const { port } = createFakePort();
    postWalletLink(contentWindow, walletOrigin, walletBoot.frameId, port);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      { protocol: PROTOCOL_VERSION, type: "wallet.link", frameId: walletBoot.frameId },
      walletOrigin,
      [port],
    );
  });

  describe("watchFrameReload", () => {
    function watch() {
      const windowFake = createFakeWindow();
      vi.stubGlobal("window", windowFake.target);
      const { iframe, contentWindow } = createFakeFrame();
      const onReload = vi.fn();
      const stop = watchFrameReload(
        iframe,
        { frameOrigin: walletOrigin, boot: walletBoot },
        onReload,
      );
      return { windowFake, contentWindow, onReload, stop };
    }

    it("reports a second hello from the same window and origin", () => {
      const { windowFake, contentWindow, onReload } = watch();
      windowFake.dispatch({ origin: walletOrigin, source: contentWindow, data: hello });
      expect(onReload).toHaveBeenCalledOnce();
    });

    it("ignores another origin, another window, another frame id and a malformed message", () => {
      const { windowFake, contentWindow, onReload } = watch();
      windowFake.dispatch({ origin: sdkOrigin, source: contentWindow, data: hello });
      windowFake.dispatch({ origin: walletOrigin, source: {}, data: hello });
      windowFake.dispatch({ origin: walletOrigin, source: null, data: hello });
      windowFake.dispatch({
        origin: walletOrigin,
        source: contentWindow,
        data: { ...hello, frameId: `el_${"f".repeat(16)}` },
      });
      windowFake.dispatch({ origin: walletOrigin, source: contentWindow, data: { type: "x" } });
      expect(onReload).not.toHaveBeenCalled();
    });

    it("stops listening when asked", () => {
      const { windowFake, contentWindow, onReload, stop } = watch();
      stop();
      windowFake.dispatch({ origin: walletOrigin, source: contentWindow, data: hello });
      expect(onReload).not.toHaveBeenCalled();
      expect(windowFake.listenerCount()).toBe(0);
    });
  });
});

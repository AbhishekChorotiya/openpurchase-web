// A frame opens both links without losing a first message, whichever peer answers last.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import { BrowserMessageChannel } from "../browser-channel.fixtures.js";
import type { FrameBootParams } from "../protocol/boot-params.js";
import { createControllerSiblingLink, createElementHostLink } from "../protocol/element-links.js";
import { PROTOCOL_VERSION } from "../protocol/envelope.js";
import { openFrameLinks } from "./open-frame-links.js";

const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "element",
  frameId: `el_${"a".repeat(16)}`,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
};
const view = { sessionId: "pay_1", state: "ready" };

const linkHello = z.object({ linkNonce: z.string() });

// Lets every port message already posted reach its port.
const turn = (): Promise<unknown> => new Promise((resolve) => setImmediate(resolve));

// The frame's two peers, over ports that behave as a browser's. Each answers only when the test says so, and posts its first message in the same task as its answer, as the
// controller (`link.ready`, then the session view) and the loader (`frame.init`, then `element.configure`) do.
function createPeers() {
  vi.stubGlobal("MessageChannel", BrowserMessageChannel);
  const listeners = new Set<(event: unknown) => void>();
  const ports: MessagePort[] = [];
  let answerController: (() => void) | undefined;
  let isControllerAnswering = false;
  const parent = {
    postMessage: vi.fn(),
    [`op-ctl-${boot.controllerId}`]: {
      postMessage(...[data, , transfer]: [unknown, string, readonly MessagePort[]]) {
        const [port] = transfer;
        const { linkNonce } = linkHello.parse(data);
        if (port === undefined) return;
        ports.push(port);
        answerController = () => {
          port.postMessage({ protocol: PROTOCOL_VERSION, type: "link.ready", linkNonce });
          port.postMessage({
            protocol: PROTOCOL_VERSION,
            type: "session.view",
            id: 1,
            payload: view,
          });
        };
        if (isControllerAnswering) answerController();
      },
    },
  };
  vi.stubGlobal("location", { origin: "https://sdk.example" });
  vi.stubGlobal("window", {
    parent,
    addEventListener: (...[, listener]: [string, (event: unknown) => void]) => {
      listeners.add(listener);
    },
    removeEventListener: (...[, listener]: [string, (event: unknown) => void]) => {
      listeners.delete(listener);
    },
  });
  return {
    /** The controller answers the hello it has, and any that comes later. */
    answerController() {
      isControllerAnswering = true;
      answerController?.();
    },
    answerHost() {
      const { port1, port2 } = new MessageChannel();
      ports.push(port1);
      for (const listener of [...listeners]) {
        listener({
          origin: boot.hostOrigin,
          source: parent,
          data: { protocol: PROTOCOL_VERSION, type: "frame.init", frameId: boot.frameId },
          ports: [port2],
        });
      }
      port1.postMessage({
        protocol: PROTOCOL_VERSION,
        type: "element.configure",
        id: 1,
        payload: { locale: "en" },
      });
    },
    close() {
      for (const port of ports) port.close();
    },
  };
}

// Opens the links and listens as a frame does: in the turn the links arrive.
async function openAsFrame() {
  const received: unknown[] = [];
  const { hostPort, controllerPort } = await openFrameLinks(boot);
  const host = createElementHostLink(hostPort);
  const controller = createControllerSiblingLink(controllerPort);
  host.on("element.configure", (payload) => received.push(payload));
  controller.on("session.view", (payload) => received.push(payload));
  return {
    received,
    close() {
      host.close();
      controller.close();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("openFrameLinks", () => {
  it.each([
    { late: "host", first: "answerController", second: "answerHost" },
    { late: "controller", first: "answerHost", second: "answerController" },
  ] as const)(
    "keeps both first messages when the $late answers last",
    async ({ first, second }) => {
      const peers = createPeers();
      const opening = openAsFrame();
      peers[first]();
      await turn();
      await turn();
      peers[second]();
      const frame = await opening;

      await vi.waitFor(() => {
        expect(frame.received).toHaveLength(2);
      });
      expect(frame.received).toEqual(expect.arrayContaining([view, { locale: "en" }]));
      frame.close();
      peers.close();
    },
  );
});

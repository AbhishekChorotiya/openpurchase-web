// A `MessageChannel` with the browser's rule that Node's lacks: a started port never stops, so a message that arrives while the
// port has no listener is lost (Node buffers it until a listener comes back). Each message is delivered in its own task.
class BrowserMessagePort extends EventTarget {
  peer: BrowserMessagePort | undefined;
  private queued: unknown[] | undefined = [];
  private isClosed = false;
  private handler: ((event: Event) => void) | null = null;

  set onmessage(handler: ((event: Event) => void) | null) {
    if (this.handler) this.removeEventListener("message", this.handler);
    this.handler = handler;
    if (handler) this.addEventListener("message", handler);
    this.start();
  }

  start(): void {
    const queued = this.queued ?? [];
    this.queued = undefined;
    for (const data of queued) this.deliver(data);
  }

  postMessage(data: unknown): void {
    const { peer } = this;
    if (peer?.queued) peer.queued.push(data);
    else peer?.deliver(data);
  }

  close(): void {
    this.isClosed = true;
  }

  private deliver(data: unknown): void {
    setImmediate(() => {
      if (!this.isClosed) this.dispatchEvent(new MessageEvent("message", { data }));
    });
  }
}

export class BrowserMessageChannel {
  readonly port1 = new BrowserMessagePort();
  readonly port2 = new BrowserMessagePort();

  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

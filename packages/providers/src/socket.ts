/**
 * A WebSocket kept open (ADR 0035): reconnects by itself with a growing pause, sends a keep-alive,
 * and treats a silent connection as dead. For the public streams read all the time (liquidations);
 * it knows nothing of what the messages mean.
 */

/** The part of a WebSocket used here: Node's global `WebSocket` has it, a test double too. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface StreamSocketOptions {
  /** The provider's name, in the log. */
  readonly service: string;
  readonly url: string;
  /** Called on each connection, to subscribe; `send` writes on this connection. */
  readonly onOpen?: (send: (text: string) => void) => void | Promise<void>;
  readonly onMessage: (text: string) => void;
  /** A keep-alive text and how often it is sent. */
  readonly heartbeat?: { readonly text: string; readonly everyMs: number };
  /** No message for this long: the connection is dead and is opened again. */
  readonly idleMs: number;
  readonly connect?: SocketFactory | undefined;
  /** Connections, closures and failures, for the log. */
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 60_000;
/** A connection that lived this long was good: the next pause starts again from the first. */
const GOOD_CONNECTION_MS = 60_000;

const defaultConnect: SocketFactory = (url) => new WebSocket(url);

const textOf = (data: unknown): string | undefined => {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data))
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return undefined;
};

export class StreamSocket {
  readonly #options: StreamSocketOptions;
  #socket: SocketLike | undefined;
  #stopped = true;
  #pauseMs = FIRST_PAUSE_MS;
  #openedAt = 0;
  #lastMessageAt = 0;
  #timers: ReturnType<typeof setInterval>[] = [];
  #retry: ReturnType<typeof setTimeout> | undefined;

  constructor(options: StreamSocketOptions) {
    this.#options = options;
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#open();
  }

  /** Writes on the open connection; false without one. */
  send(text: string): boolean {
    if (!this.#socket || this.#openedAt === 0) return false;
    this.#socket.send(text);
    return true;
  }

  stop(): void {
    this.#stopped = true;
    if (this.#retry) clearTimeout(this.#retry);
    this.#drop();
  }

  #open(): void {
    const { url, connect = defaultConnect } = this.#options;
    let socket: SocketLike;
    try {
      socket = connect(url);
    } catch (error) {
      this.#options.onEvent?.('error', { service: this.#options.service, error: String(error) });
      this.#scheduleRetry();
      return;
    }
    this.#socket = socket;
    socket.addEventListener('open', () => {
      this.#opened(socket);
    });
    socket.addEventListener('message', (event) => {
      if (socket !== this.#socket) return;
      this.#lastMessageAt = Date.now();
      const text = textOf(event.data);
      if (text !== undefined) this.#options.onMessage(text);
    });
    socket.addEventListener('error', () => {
      if (socket === this.#socket) this.#options.onEvent?.('error', { service: this.#options.service });
    });
    socket.addEventListener('close', () => {
      if (socket === this.#socket) this.#closed();
    });
  }

  #opened(socket: SocketLike): void {
    if (socket !== this.#socket) return;
    this.#openedAt = Date.now();
    this.#lastMessageAt = this.#openedAt;
    this.#options.onEvent?.('open', { service: this.#options.service });
    const { heartbeat, idleMs } = this.#options;
    if (heartbeat) {
      this.#timers.push(
        setInterval(() => {
          this.send(heartbeat.text);
        }, heartbeat.everyMs),
      );
    }
    this.#timers.push(
      setInterval(
        () => {
          if (Date.now() - this.#lastMessageAt > idleMs) this.#closed();
        },
        Math.max(1000, Math.floor(idleMs / 4)),
      ),
    );
    const subscribed = this.#options.onOpen?.((text) => {
      if (socket === this.#socket) socket.send(text);
    });
    Promise.resolve(subscribed).catch((error: unknown) => {
      this.#options.onEvent?.('error', { service: this.#options.service, error: String(error) });
      if (socket === this.#socket) this.#closed();
    });
  }

  /** The connection is gone (closed, silent or failed to subscribe): open another after a pause. */
  #closed(): void {
    const lived = this.#openedAt === 0 ? 0 : Date.now() - this.#openedAt;
    this.#drop();
    this.#options.onEvent?.('close', { service: this.#options.service, livedMs: lived });
    if (lived >= GOOD_CONNECTION_MS) this.#pauseMs = FIRST_PAUSE_MS;
    this.#scheduleRetry();
  }

  #scheduleRetry(): void {
    if (this.#stopped) return;
    const pause = this.#pauseMs;
    this.#pauseMs = Math.min(LONGEST_PAUSE_MS, pause * 2);
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      if (!this.#stopped) this.#open();
    }, pause);
  }

  #drop(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    const socket = this.#socket;
    this.#socket = undefined;
    this.#openedAt = 0;
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  }
}

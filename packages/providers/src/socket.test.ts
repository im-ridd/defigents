import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StreamSocket, type SocketLike } from './socket.ts';

type Listener = (event: { data: unknown }) => void;

class FakeSocket implements SocketLike {
  readonly sent: string[] = [];
  closed = false;
  readonly #listeners = new Map<string, Listener[]>();

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  emit(type: 'open' | 'close' | 'error' | 'message', data?: unknown): void {
    for (const listener of this.#listeners.get(type) ?? []) listener({ data });
  }
}

describe('stream socket', () => {
  let sockets: FakeSocket[];
  const connect = (): FakeSocket => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('subscribes on each connection, passes the messages on and sends the keep-alive', () => {
    const messages: string[] = [];
    const stream = new StreamSocket({
      service: 'test',
      url: 'wss://example.test',
      connect,
      idleMs: 60_000,
      heartbeat: { text: 'ping', everyMs: 20_000 },
      onOpen: (send) => {
        send('subscribe');
      },
      onMessage: (text) => messages.push(text),
    });
    stream.start();
    sockets[0]?.emit('open');
    sockets[0]?.emit('message', 'one');
    sockets[0]?.emit('message', new TextEncoder().encode('two'));
    vi.advanceTimersByTime(20_000);
    expect(sockets[0]?.sent).toEqual(['subscribe', 'ping']);
    expect(messages).toEqual(['one', 'two']);
    stream.stop();
    expect(sockets[0]?.closed).toBe(true);
  });

  it('opens again after a closure, waiting longer each time, and again from the start after a good one', () => {
    const stream = new StreamSocket({ service: 'test', url: 'u', connect, idleMs: 60_000, onMessage: () => undefined });
    stream.start();
    sockets[0]?.emit('close');
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    sockets[1]?.emit('close');
    vi.advanceTimersByTime(2000);
    expect(sockets).toHaveLength(3);
    sockets[2]?.emit('open');
    vi.advanceTimersByTime(30_000);
    sockets[2]?.emit('message', 'alive');
    vi.advanceTimersByTime(40_000);
    sockets[2]?.emit('close');
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(4);
    stream.stop();
  });

  it('treats a silent connection as dead, and stays closed once stopped', () => {
    const stream = new StreamSocket({ service: 'test', url: 'u', connect, idleMs: 10_000, onMessage: () => undefined });
    stream.start();
    sockets[0]?.emit('open');
    vi.advanceTimersByTime(12_500);
    expect(sockets[0]?.closed).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    stream.stop();
    sockets[1]?.emit('close');
    vi.advanceTimersByTime(120_000);
    expect(sockets).toHaveLength(2);
  });
});

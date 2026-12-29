import { describe, expect, it } from 'vitest';
import { ProviderError } from './errors.ts';
import { DEFAULT_GATE_POLICY, ProviderGate, type GatePolicy } from './gate.ts';
import { HttpClient, type FetchFn } from './http.ts';
import { isJsonRpcRateLimit, jsonRpc } from './json-rpc.ts';
import { MemoryQuotaStore } from './quota.ts';
import { constantFetch, jsonResponse, ManualClock } from './testing/fixtures.ts';

const POLICY: GatePolicy = { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 };

function failing(kind: ProviderError['kind'], times: number, retryAfterMs?: number): () => Promise<string> {
  let calls = 0;
  return () => {
    calls += 1;
    if (calls <= times) return Promise.reject(new ProviderError('svc', kind, 'boom', { retryAfterMs }));
    return Promise.resolve(`ok after ${calls}`);
  };
}

describe('ProviderGate', () => {
  it('spreads calls over time instead of bursting', async () => {
    const clock = new ManualClock();
    const gate = new ProviderGate('svc', POLICY, { clock });
    const start = clock.now();
    const stamps: number[] = [];
    for (let i = 0; i < 4; i++) await gate.run(() => Promise.resolve(stamps.push(clock.now() - start)));
    expect(stamps).toEqual([0, 100, 200, 300]);
  });

  it('retries temporary failures with exponential backoff', async () => {
    const clock = new ManualClock();
    const gate = new ProviderGate('svc', { ...POLICY, minIntervalMs: 0 }, { clock });
    await expect(gate.run(failing('transient', 2))).resolves.toBe('ok after 3');
    expect(clock.sleeps).toEqual([500, 1000]);
  });

  it('honours Retry-After on rate limits, but gives up when the wait is too long', async () => {
    const clock = new ManualClock();
    const gate = new ProviderGate('svc', { ...POLICY, minIntervalMs: 0 }, { clock });
    await expect(gate.run(failing('rate-limited', 1, 3000))).resolves.toBe('ok after 2');
    expect(clock.sleeps).toEqual([3000]);
    await expect(gate.run(failing('rate-limited', 1, 60_000))).rejects.toMatchObject({ kind: 'rate-limited' });
  });

  it('never retries requests the provider rejected', async () => {
    const gate = new ProviderGate('svc', POLICY, { clock: new ManualClock() });
    await expect(gate.run(failing('rejected', 1))).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('enforces daily quotas and reports when they reset', async () => {
    const clock = new ManualClock(Date.UTC(2026, 10, 30, 23, 0));
    const gate = new ProviderGate(
      'svc',
      { ...POLICY, minIntervalMs: 0, quota: { perDay: 2 } },
      { clock, quotaStore: new MemoryQuotaStore(clock) },
    );
    await gate.run(() => Promise.resolve(1));
    await gate.run(() => Promise.resolve(2));
    await expect(gate.run(() => Promise.resolve(3))).rejects.toMatchObject({
      kind: 'quota-exhausted',
      retryAfterMs: 3_600_000,
    });
    clock.advance(3_600_000);
    await expect(gate.run(() => Promise.resolve(4))).resolves.toBe(4);
  });

  it('opens the circuit after repeated failures and probes once after the cooldown', async () => {
    const clock = new ManualClock();
    const policy: GatePolicy = {
      ...POLICY,
      minIntervalMs: 0,
      maxAttempts: 1,
      breaker: { failureThreshold: 2, cooldownMs: 10_000 },
    };
    const gate = new ProviderGate('svc', policy, { clock });
    const broken = (): Promise<never> => Promise.reject(new ProviderError('svc', 'transient', 'down'));
    await expect(gate.run(broken)).rejects.toMatchObject({ kind: 'transient' });
    await expect(gate.run(broken)).rejects.toMatchObject({ kind: 'transient' });
    expect(gate.breakerState()).toBe('open');
    let called = false;
    await expect(
      gate.run(() => {
        called = true;
        return Promise.resolve();
      }),
    ).rejects.toMatchObject({ kind: 'circuit-open' });
    expect(called).toBe(false);
    clock.advance(10_000);
    expect(gate.breakerState()).toBe('half-open');
    await expect(gate.run(() => Promise.resolve('back'))).resolves.toBe('back');
    expect(gate.breakerState()).toBe('closed');
  });
});

describe('HttpClient', () => {
  const clock = new ManualClock();
  const client = (fetch: FetchFn): HttpClient =>
    new HttpClient(new ProviderGate('svc', { ...POLICY, maxAttempts: 1 }, { clock }), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
    });

  it.each([
    [429, 'rate-limited'],
    [500, 'transient'],
    [503, 'transient'],
    [401, 'auth'],
    [403, 'auth'],
    [404, 'rejected'],
  ] as const)('classifies HTTP %i as %s', async (status, kind) => {
    await expect(client(constantFetch(status, {})).json({ url: 'https://example.test/x' })).rejects.toMatchObject({
      kind,
    });
  });

  it('reads pages as text, with the same classification of failures', async () => {
    let accept: string | undefined;
    const http = client((_url, init) => {
      accept = new Headers(init.headers).get('accept') ?? undefined;
      return Promise.resolve(new Response('<html>ok</html>', { status: 200 }));
    });
    await expect(http.text({ url: 'https://example.test/page' })).resolves.toBe('<html>ok</html>');
    expect(accept).toBe('text/html');
    await expect(client(constantFetch(429, {})).text({ url: 'https://example.test/page' })).rejects.toMatchObject({
      kind: 'rate-limited',
    });
  });

  it('reads bytes as they are, up to the size given', async () => {
    const body = Uint8Array.of(0, 255, 7);
    const http = client(() => Promise.resolve(new Response(body, { status: 200 })));
    await expect(http.bytes({ url: 'https://example.test/picture' }, 3)).resolves.toEqual(body);
    await expect(http.bytes({ url: 'https://example.test/picture' }, 2)).rejects.toMatchObject({
      kind: 'invalid-response',
    });
    await expect(client(constantFetch(404, {})).bytes({ url: 'https://example.test/x' }, 9)).rejects.toMatchObject({
      kind: 'rejected',
    });
  });

  it('recognises rate limits delivered with HTTP 200', async () => {
    const body = { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Your app has exceeded its compute units' } };
    await expect(client(constantFetch(200, body)).json({ url: 'https://example.test/rpc' })).rejects.toMatchObject({
      kind: 'rate-limited',
    });
  });

  it('turns network failures into transient errors without leaking the URL', async () => {
    const http = new HttpClient(new ProviderGate('svc', { ...POLICY, maxAttempts: 1 }, { clock }), {
      fetch: () => Promise.reject(new TypeError('fetch failed https://secret.test/v2/KEY')),
    });
    const error = await http.json({ url: 'https://secret.test/v2/KEY' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'transient' });
    expect((error as Error).message).not.toContain('KEY');
  });

  it('sends JSON bodies and parses JSON-RPC results', async () => {
    let sent: unknown;
    const http = new HttpClient(new ProviderGate('svc', POLICY, { clock }), {
      fetch: (_url, init) => {
        sent = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: '0x10' }));
      },
    });
    await expect(jsonRpc(http, 'https://rpc.test', 'eth_getBalance', ['0xabc', 'latest'])).resolves.toBe('0x10');
    expect(sent).toEqual({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: ['0xabc', 'latest'] });
  });

  it('keeps integers beyond 2^53 exact when asked to', async () => {
    const text = '{"jsonrpc":"2.0","id":1,"result":{"value":9300003431660336,"price":1.5}}';
    const make = (preciseIntegers: boolean): HttpClient =>
      new HttpClient(new ProviderGate('svc', POLICY, { clock }), {
        fetch: () => Promise.resolve(new Response(text, { status: 200 })),
        preciseIntegers,
      });
    await expect(jsonRpc(make(true), 'https://rpc.test', 'getBalance', [])).resolves.toEqual({
      value: 9_300_003_431_660_336n,
      price: 1.5,
    });
    await expect(jsonRpc(make(false), 'https://rpc.test', 'getBalance', [])).resolves.toEqual({
      value: 9_300_003_431_660_336,
      price: 1.5,
    });
  });

  it('reports other JSON-RPC errors as rejected requests', async () => {
    const http = new HttpClient(new ProviderGate('svc', POLICY, { clock }), {
      fetch: constantFetch(200, { jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted' } }),
    });
    await expect(jsonRpc(http, 'https://rpc.test', 'eth_call', [])).rejects.toMatchObject({ kind: 'rejected' });
  });
});

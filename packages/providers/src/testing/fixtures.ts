import type { Clock } from '../clock.ts';
import { preciseReviver, type FetchFn } from '../http.ts';

/**
 * A request/response pair recorded from the real provider (see each adapter package's
 * `fixtures/README.md`). Keys are replaced by `test-key` before saving.
 */
export interface RecordedExchange {
  readonly request: { readonly method: string; readonly url: string; readonly body?: unknown };
  readonly response: {
    readonly status: number;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body: unknown;
  };
}

/** The key every recorded fixture uses in place of the real one. */
export const TEST_API_KEY = 'test-key';

/** JSON with sorted object keys, so that bodies match regardless of key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) return inner;
    const entries = Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries);
  });
}

function requestKey(method: string, url: string, body: unknown): string {
  return `${method.toUpperCase()} ${url} ${body === undefined ? '' : canonicalJson(body)}`;
}

function bodyOf(init: RequestInit): unknown {
  return typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
}

declare global {
  interface JSON {
    rawJSON(text: string): unknown;
  }
}

/** JSON text where bigints are written as plain integers (exact), as providers send them. */
export function preciseJson(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_key, inner: unknown) => (typeof inner === 'bigint' ? JSON.rawJSON(inner.toString()) : inner),
    space,
  );
}

/** Parses fixture text keeping integers beyond 2^53 exact (as bigint). */
export function parsePreciseJson(text: string): unknown {
  return JSON.parse(text, preciseReviver);
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(preciseJson(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/**
 * Fetch that replays recorded exchanges. Any request that was not recorded fails the test:
 * no live call can ever happen in CI.
 */
export function replayFetch(exchanges: readonly RecordedExchange[]): FetchFn {
  const byKey = new Map(
    exchanges.map((e) => [requestKey(e.request.method, e.request.url, e.request.body), e.response] as const),
  );
  return (url, init) => {
    const key = requestKey(init.method ?? 'GET', url, bodyOf(init));
    const response = byKey.get(key);
    if (!response) return Promise.reject(new Error(`richiesta non registrata nelle fixture: ${key.slice(0, 300)}`));
    return Promise.resolve(jsonResponse(response.status, response.body, response.headers));
  };
}

function scrub(text: string, secrets: readonly string[]): string {
  return secrets.filter((s) => s.length > 0).reduce((out, secret) => out.replaceAll(secret, TEST_API_KEY), text);
}

/**
 * Real fetch that records every exchange for `scripts/record-fixtures.ts`, with every secret
 * replaced by TEST_API_KEY in URL and body. Response headers are not kept.
 */
export function recordingFetch(secrets: readonly string[]): { fetch: FetchFn; exchanges: RecordedExchange[] } {
  const exchanges: RecordedExchange[] = [];
  const recorder: FetchFn = async (url, init) => {
    const response = await fetch(url, init);
    const text = await response.text();
    const body = bodyOf(init);
    exchanges.push({
      request: {
        method: init.method ?? 'GET',
        url: scrub(url, secrets),
        ...(body === undefined ? {} : { body: JSON.parse(scrub(JSON.stringify(body), secrets)) as unknown }),
      },
      response: { status: response.status, body: text.length > 0 ? parsePreciseJson(text) : null },
    });
    return new Response(text, { status: response.status, headers: response.headers });
  };
  return { fetch: recorder, exchanges };
}

/** Fetch that always answers the same way, whatever the request. */
export function constantFetch(status: number, body: unknown, headers: Record<string, string> = {}): FetchFn {
  return () => Promise.resolve(jsonResponse(status, body, headers));
}

/** Virtual clock: `sleep` advances time instantly and is recorded, so tests never wait. */
export class ManualClock implements Clock {
  #now: number;
  readonly sleeps: number[] = [];

  constructor(start = Date.UTC(2026, 10, 30, 12)) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  advance(ms: number): void {
    this.#now += ms;
  }

  sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.#now += Math.max(0, ms);
    return Promise.resolve();
  }
}

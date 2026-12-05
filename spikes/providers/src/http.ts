import { z } from 'zod';
import { redact } from './env.ts';

export interface HttpErrorDetails {
  status?: number | undefined;
  /** Network error code from the runtime (EAI_AGAIN, ECONNRESET...). */
  code?: string | undefined;
  retryAfterMs?: number | undefined;
}

export class HttpError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, details: HttpErrorDetails = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = details.status;
    this.code = details.code;
    this.retryAfterMs = details.retryAfterMs;
  }
}

const MAX_ATTEMPTS = 4;
const TRANSIENT_CODES = new Set([
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNRESET',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

export interface ProviderMetrics {
  calls: number;
  retries: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  /** Last value seen for the quota/rate-limit headers each provider exposes. */
  quota: Record<string, string>;
}

/** Minimum spacing between two calls to the same provider, to stay inside free-tier rate limits. */
const MIN_INTERVAL_MS: Record<string, number> = {
  zerion: 1100,
  blockscout: 250,
  etherscan: 500,
  alchemy: 300,
  'alchemy-rpc': 200,
  drpc: 100,
  helius: 600,
  'solana-rpc': 300,
  defillama: 200,
  hyperliquid: 250,
  nansen: 250,
  steem: 100,
  hive: 100,
};

const QUOTA_HEADERS = [
  'x-credits-remaining',
  'x-ratelimit-remaining',
  'ratelimit-org-day-remaining',
  'ratelimit-org-month-remaining',
  'ratelimit-org-tier',
  'x-nansen-credits-cost',
  'x-nansen-credits-used',
  'x-nansen-credits-remaining',
];

const metrics = new Map<string, ProviderMetrics>();
const slots = new Map<string, Promise<void>>();

export function allMetrics(): ReadonlyMap<string, ProviderMetrics> {
  return metrics;
}

function metricsFor(provider: string): ProviderMetrics {
  let entry = metrics.get(provider);
  if (!entry) {
    entry = { calls: 0, retries: 0, errors: 0, totalMs: 0, maxMs: 0, quota: {} };
    metrics.set(provider, entry);
  }
  return entry;
}

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Serialises calls per provider: each call waits for the previous one plus the provider's interval. */
function acquireSlot(provider: string): Promise<void> {
  const interval = MIN_INTERVAL_MS[provider] ?? 0;
  const previous = slots.get(provider) ?? Promise.resolve();
  slots.set(
    provider,
    previous.then(() => sleep(interval)),
  );
  return previous;
}

function captureQuota(entry: ProviderMetrics, headers: Headers): void {
  for (const name of QUOTA_HEADERS) {
    const value = headers.get(name);
    if (value !== null) entry.quota[name] = value;
  }
}

export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return redact(String(error));
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : '';
  return redact(`${error.message}${cause}`);
}

/** Retries temporary failures (DNS hiccups, dropped connections, HTTP 429) with backoff. */
export async function fetchJson(
  provider: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = 25_000,
): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchOnce(provider, url, init, timeoutMs);
    } catch (error) {
      const wait = retryDelay(error, attempt);
      if (wait === undefined) {
        metricsFor(provider).errors += 1;
        throw error;
      }
      metricsFor(provider).retries += 1;
      await sleep(wait);
    }
  }
}

function retryDelay(error: unknown, attempt: number): number | undefined {
  if (attempt >= MAX_ATTEMPTS || !(error instanceof HttpError)) return undefined;
  if (error.status === 429) return error.retryAfterMs ?? 2000 * attempt;
  if (error.status === undefined && error.code !== undefined && TRANSIENT_CODES.has(error.code)) return 1000 * 2 ** (attempt - 1);
  return undefined;
}

function retryAfterMs(headers: Headers): number | undefined {
  const value = headers.get('retry-after') ?? headers.get('ratelimit-org-second-reset');
  const seconds = value === null ? Number.NaN : Number.parseFloat(value);
  return Number.isFinite(seconds) ? Math.max(500, seconds * 1000) : undefined;
}

function networkCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause = error.cause as { code?: unknown } | undefined;
  return typeof cause?.code === 'string' ? cause.code : undefined;
}

async function fetchOnce(provider: string, url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  await acquireSlot(provider);
  const entry = metricsFor(provider);
  entry.calls += 1;
  const started = performance.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    captureQuota(entry, res.headers);
    const text = await res.text();
    if (!res.ok) {
      throw new HttpError(redact(`HTTP ${res.status}: ${text.slice(0, 300)}`), {
        status: res.status,
        retryAfterMs: retryAfterMs(res.headers),
      });
    }
    return text.length > 0 ? JSON.parse(text) : null;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(errorText(error), { code: networkCode(error) });
  } finally {
    const elapsed = performance.now() - started;
    entry.totalMs += elapsed;
    entry.maxMs = Math.max(entry.maxMs, elapsed);
  }
}

export function postJsonInit(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

const RpcResponseSchema = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number().optional(), message: z.string() }).optional(),
});

export async function jsonRpc(provider: string, url: string, method: string, params: unknown): Promise<unknown> {
  const raw = await fetchJson(provider, url, postJsonInit({ jsonrpc: '2.0', id: 1, method, params }));
  const response = RpcResponseSchema.parse(raw);
  if (response.error) throw new HttpError(redact(`RPC ${method}: ${response.error.message}`));
  return response.result;
}

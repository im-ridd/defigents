import { ProviderError } from './errors.ts';
import type { ProviderGate } from './gate.ts';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface HttpRequest {
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as JSON. */
  readonly body?: unknown;
}

export interface HttpClientOptions {
  /** Injected in tests (recorded fixtures); defaults to the global fetch. */
  readonly fetch?: FetchFn | undefined;
  readonly timeoutMs?: number | undefined;
  /** Recognises "rate limit" errors that the provider returns with HTTP 200. */
  readonly detectRateLimit?: ((body: unknown) => boolean) | undefined;
  /**
   * Integers beyond 2^53 arrive as `bigint` (read from the response text) instead of a rounded
   * number. For providers that send amounts as JSON numbers (Solana lamports).
   */
  readonly preciseIntegers?: boolean | undefined;
  /**
   * Error statuses whose JSON body is the answer, for providers that explain a refusal in the body
   * (Telegram: a blocked chat is HTTP 403). The caller reads the body; the gate counts a success.
   */
  readonly answeredStatuses?: readonly number[] | undefined;
}

const INTEGER_TEXT = /^-?\d+$/;

/** JSON.parse reviver (with source access, Node 21+): unsafe integers become exact bigints. */
export function preciseReviver(_key: string, value: unknown, context?: { source?: string }): unknown {
  if (typeof value !== 'number' || Number.isSafeInteger(value)) return value;
  const source = context?.source;
  return source !== undefined && INTEGER_TEXT.test(source) ? BigInt(source) : value;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const AUTH_STATUSES = new Set([401, 403]);

function retryAfterMs(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  if (value === null) return undefined;
  const seconds = Number.parseFloat(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function statusError(service: string, response: Response): ProviderError {
  const status = response.status;
  if (status === 429) {
    return new ProviderError(service, 'rate-limited', 'HTTP 429', { retryAfterMs: retryAfterMs(response.headers) });
  }
  if (status >= 500) return new ProviderError(service, 'transient', `HTTP ${status}`);
  if (AUTH_STATUSES.has(status)) return new ProviderError(service, 'auth', `HTTP ${status}: credenziali rifiutate`);
  return new ProviderError(service, 'rejected', `HTTP ${status}`);
}

function networkError(service: string, error: unknown): ProviderError {
  const name = error instanceof Error ? error.name : '';
  const message = name === 'TimeoutError' ? 'timeout' : 'errore di rete';
  // The cause is kept for debugging but never printed with the message: it may contain the URL.
  return new ProviderError(service, 'transient', message, { cause: error });
}

/**
 * JSON over HTTP for one external service, always through its gate. Errors are classified
 * (see ProviderError) and their messages never include URLs (keys live in some URLs), headers or bodies.
 */
export class HttpClient {
  readonly #gate: ProviderGate;
  readonly #fetch: FetchFn;
  readonly #timeoutMs: number;
  readonly #detectRateLimit: ((body: unknown) => boolean) | undefined;
  readonly #preciseIntegers: boolean;
  readonly #answered: ReadonlySet<number>;

  constructor(gate: ProviderGate, options: HttpClientOptions = {}) {
    this.#gate = gate;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#detectRateLimit = options.detectRateLimit;
    this.#preciseIntegers = options.preciseIntegers ?? false;
    this.#answered = new Set(options.answeredStatuses ?? []);
  }

  get service(): string {
    return this.#gate.service;
  }

  json(request: HttpRequest): Promise<unknown> {
    return this.#gate.run(() => this.#once(request));
  }

  /** The body as text (an HTML page), through the same gate and error classification. */
  text(request: HttpRequest): Promise<string> {
    return this.#gate.run(async () =>
      this.#read(await this.#send({ ...request, headers: { accept: 'text/html', ...request.headers } })),
    );
  }

  /** The body as it is (a picture), refused past `maxBytes`, through the same gate and error classification. */
  bytes(request: HttpRequest, maxBytes: number): Promise<Uint8Array> {
    return this.#gate.run(async () => {
      const response = await this.#send({ ...request, headers: { accept: '*/*', ...request.headers } });
      return this.#readBytes(response, maxBytes);
    });
  }

  async #once(request: HttpRequest): Promise<unknown> {
    const body = await this.#parse(await this.#send(request));
    if (this.#detectRateLimit?.(body) === true) {
      throw new ProviderError(this.#gate.service, 'rate-limited', 'limite di richieste (risposta HTTP 200)');
    }
    return body;
  }

  async #send(request: HttpRequest): Promise<Response> {
    const service = this.#gate.service;
    const headers: Record<string, string> = { accept: 'application/json', ...request.headers };
    const init: RequestInit = {
      method: request.method ?? 'GET',
      headers,
      signal: AbortSignal.timeout(this.#timeoutMs),
    };
    if (request.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(request.body);
    }
    let response: Response;
    try {
      response = await this.#fetch(request.url, init);
    } catch (error) {
      throw networkError(service, error);
    }
    if (!response.ok && !this.#answered.has(response.status)) throw statusError(service, response);
    return response;
  }

  async #read(response: Response): Promise<string> {
    try {
      return await response.text();
    } catch (error) {
      throw networkError(this.#gate.service, error);
    }
  }

  /** Read piece by piece: a body that is too big is dropped without being held whole. */
  async #readBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
    const service = this.#gate.service;
    const pieces: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const piece of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        size += piece.byteLength;
        if (size > maxBytes) break;
        pieces.push(piece);
      }
    } catch (error) {
      throw networkError(service, error);
    }
    if (size > maxBytes) throw new ProviderError(service, 'invalid-response', 'the answer is too big');
    const whole = new Uint8Array(size);
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.byteLength;
    }
    return whole;
  }

  async #parse(response: Response): Promise<unknown> {
    const text = await this.#read(response);
    if (text.length === 0) return null;
    try {
      return this.#preciseIntegers ? (JSON.parse(text, preciseReviver) as unknown) : (JSON.parse(text) as unknown);
    } catch (error) {
      throw new ProviderError(this.#gate.service, 'invalid-response', 'risposta non JSON', { cause: error });
    }
  }
}

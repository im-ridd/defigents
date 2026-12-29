import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { SignerError } from '../errors.ts';
import type { Logger } from '../log.ts';
import type { Vault } from '../vault/vault.ts';
import { ROUTES, type Caller, type Route } from './routes.ts';

/** Largest accepted body: a swap built by a router (Agents 3-8) can carry tens of kilobytes of calldata. */
const MAX_BODY_BYTES = 96 * 1024;

/** HTTP status of each error code; anything else is a 500 that says nothing more. */
const STATUS_BY_CODE: Record<string, number> = {
  INVALID_REQUEST: 400,
  UNAUTHORIZED: 401,
  WRONG_PASSPHRASE: 403,
  NOT_FOUND: 404,
  KEY_NOT_FOUND: 404,
  WALLET_NOT_FOUND: 404,
  ALREADY_INITIALIZED: 409,
  NOT_INITIALIZED: 409,
  KEY_EXISTS: 409,
  NOT_A_PHRASE: 409,
  PAYLOAD_TOO_LARGE: 413,
  INVALID_SECRET: 422,
  TX_REFUSED: 422,
  DESTINATION_NOT_ALLOWED: 403,
  WALLET_PAUSED: 423,
  WEAK_PASSPHRASE: 422,
  FORBIDDEN: 403,
  ACTION_REFUSED: 422,
  MANDATE_REFUSED: 403,
  PLATFORM_LIMIT: 429,
  NO_TRADING_KEY: 409,
  DEPOSITS_NOT_READY: 409,
  DEPOSITS_PAUSED: 423,
  PHRASE_EXISTS: 409,
  TICKET_NOT_FOUND: 404,
  TICKET_EXISTS: 409,
  TICKET_REFUSED: 403,
  SIGNER_LOCKED: 423,
  TOO_MANY_ATTEMPTS: 429,
};

class HttpError extends SignerError {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Who presents the bearer token, compared in constant time with every known token (hashing first
 * makes the lengths equal); undefined when it is none of them.
 */
function callerOf(request: IncomingMessage, tokens: ReadonlyMap<Caller, Buffer>): Caller | undefined {
  const header = request.headers.authorization ?? '';
  const presented = digest(header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '');
  let found: Caller | undefined;
  for (const [caller, expected] of tokens) {
    if (timingSafeEqual(presented, expected)) found = caller;
  }
  return found;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new HttpError('PAYLOAD_TOO_LARGE', 'request body too large');
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  chunks.forEach((chunk) => chunk.fill(0));
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError('INVALID_REQUEST', 'body is not JSON');
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    // Answers can hold a recovery phrase: nothing on the way may keep them.
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/** What an unexpected error was, for the log: its class and code, never its message. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? `${error.name}:${code}` : error.name;
}

function failure(error: unknown): { status: number; code: string; message: string; error?: string } {
  if (error instanceof SignerError && error.code in STATUS_BY_CODE) {
    return { status: STATUS_BY_CODE[error.code] ?? 500, code: error.code, message: error.message };
  }
  return { status: 500, code: 'INTERNAL', message: 'internal signer error', error: describe(error) };
}

function findRoute(method: string | undefined, path: string): Route {
  const found = ROUTES.find((r) => r.method === method && r.path === path);
  if (!found) throw new HttpError('NOT_FOUND', 'no such route');
  return found;
}

async function dispatch(vault: Vault, route: Route, caller: Caller, request: IncomingMessage): Promise<unknown> {
  if (!route.callers.includes(caller)) throw new HttpError('FORBIDDEN', 'this caller may not use this route');
  const parsed = route.body.safeParse(await readJson(request));
  if (!parsed.success) throw new HttpError('INVALID_REQUEST', 'invalid request body');
  return route.handle(vault, parsed.data as never);
}

export interface SignerServerOptions {
  vault: Vault;
  apiToken: string;
  /** The engine's own token (ADR 0042): it reaches only the routes of orders and cancels. */
  engineToken?: string;
  log: Logger;
}

/**
 * The signer's HTTP server. `/health` answers without a token (container health check) and says
 * nothing about the state; every other route needs the bearer token. Bodies are never logged.
 */
export function createSignerServer(options: SignerServerOptions): Server {
  const tokens = new Map<Caller, Buffer>([['api', digest(options.apiToken)]]);
  if (options.engineToken !== undefined) tokens.set('engine', digest(options.engineToken));

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const started = performance.now();
    const path = (request.url ?? '/').split('?')[0] ?? '/';
    let status = 200;
    let code: string | undefined;
    let unexpected: string | undefined;
    try {
      if (request.method === 'GET' && path === '/health') {
        send(response, 200, { status: 'ok' });
        return;
      }
      const caller = callerOf(request, tokens);
      if (!caller) throw new HttpError('UNAUTHORIZED', 'missing or wrong token');
      send(response, 200, await dispatch(options.vault, findRoute(request.method, path), caller, request));
    } catch (error) {
      const result = failure(error);
      status = result.status;
      code = result.code;
      unexpected = result.error;
      send(response, status, { error: { code: result.code, message: result.message } });
    } finally {
      const known = ROUTES.some((r) => r.path === path) || path === '/health';
      options.log('request', {
        method: request.method ?? '?',
        path: known ? path : '(unknown)',
        status,
        ms: Math.round(performance.now() - started),
        ...(code ? { code } : {}),
        ...(unexpected ? { error: unexpected } : {}),
      });
    }
  };

  return createServer((request, response) => {
    void handle(request, response);
  });
}

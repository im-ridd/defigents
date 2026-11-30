import { ProviderError } from './errors.ts';
import type { HttpClient } from './http.ts';

interface RpcError {
  code?: unknown;
  message?: unknown;
}

const RATE_LIMIT_CODES = new Set([429, -32005]);
const RATE_LIMIT_MESSAGE = /rate.?limit|too many requests|exceeded .*(?:capacity|compute units|limit)/i;
const MAX_MESSAGE = 160;

function rpcErrorOf(body: unknown): RpcError | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const error: unknown = body.error;
  return typeof error === 'object' && error !== null ? error : undefined;
}

/** JSON-RPC answers "rate limited" inside an HTTP 200 body (Alchemy, dRPC, public nodes). */
export function isJsonRpcRateLimit(body: unknown): boolean {
  const error = rpcErrorOf(body);
  if (!error) return false;
  if (typeof error.code === 'number' && RATE_LIMIT_CODES.has(error.code)) return true;
  return typeof error.message === 'string' && RATE_LIMIT_MESSAGE.test(error.message);
}

/**
 * One JSON-RPC 2.0 call. Rate-limit errors are detected by the HttpClient (configure it with
 * `detectRateLimit: isJsonRpcRateLimit`); any other RPC error is a `rejected` request.
 */
export async function jsonRpc(client: HttpClient, url: string, method: string, params: unknown): Promise<unknown> {
  const body = await client.json({ url, method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params } });
  const error = rpcErrorOf(body);
  if (error) {
    const message = typeof error.message === 'string' ? error.message.slice(0, MAX_MESSAGE) : 'errore sconosciuto';
    throw new ProviderError(client.service, 'rejected', `RPC ${method}: ${message}`);
  }
  if (typeof body !== 'object' || body === null || !('result' in body)) {
    throw new ProviderError(client.service, 'invalid-response', `RPC ${method}: risposta senza result`);
  }
  return body.result;
}

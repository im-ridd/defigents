import type { RecordedExchange } from '@defigents/providers/testing';

/**
 * Account fields never read by the adapters: keys and profile metadata. Public, but key-shaped
 * strings make secret scanners (gitleaks) flag the fixtures, and they only add noise.
 */
const DROPPED = ['owner', 'active', 'posting', 'memo_key', 'json_metadata', 'posting_json_metadata'];

function trimAccount(account: unknown): unknown {
  if (typeof account !== 'object' || account === null) return account;
  return Object.fromEntries(Object.entries(account).filter(([key]) => !DROPPED.includes(key)));
}

/** Removes the dropped fields from `condenser_api.get_accounts` answers. */
export function trimExchange(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body;
  if (typeof body !== 'object' || body === null || !('result' in body) || !Array.isArray(body.result)) {
    return exchange;
  }
  return { ...exchange, response: { ...exchange.response, body: { ...body, result: body.result.map(trimAccount) } } };
}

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

type HistoryEntry = [number, { op: [string, Record<string, unknown>] } & Record<string, unknown>];

function isHistoryEntry(item: unknown): item is HistoryEntry {
  return Array.isArray(item) && item.length === 2 && typeof item[1] === 'object' && item[1] !== null && 'op' in item[1];
}

/** Transfer memos are never read; encrypted ones look like keys to secret scanners. */
function dropMemo(item: unknown): unknown {
  if (!isHistoryEntry(item)) return item;
  const [index, entry] = item;
  const [type, data] = entry.op;
  if (!('memo' in data)) return item;
  return [index, { ...entry, op: [type, { ...data, memo: '' }] }];
}

/** Blanks the memos in `condenser_api.get_account_history` answers. */
export function trimHistoryExchange(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body;
  if (typeof body !== 'object' || body === null || !('result' in body) || !Array.isArray(body.result)) {
    return exchange;
  }
  return { ...exchange, response: { ...exchange.response, body: { ...body, result: body.result.map(dropMemo) } } };
}

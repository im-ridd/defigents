/**
 * Records the crypto.org explorer fixture (no key needed), ONCE: every page, oldest first, of
 * a public validator's own account on Cronos POS. Rows keep only the fields the adapter reads
 * (memos are dropped: they carry spam links).
 * Run manually: `pnpm --filter @defigents/cosmos record-fixtures:crypto-org`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { CRONOS_POS, CryptoOrgExplorer } from '../src/index.ts';
import { CRO_VALIDATOR_ACCOUNT } from '../src/test-wallets.ts';

/** Pages recorded (the whole history of the account, read 2026-12-09), with this many transactions each. */
const PAGES = 6;
const PAGE_SIZE = 40;

const CONTENT_KEYS = new Set([
  'fromAddress',
  'toAddress',
  'amount',
  'inputs',
  'outputs',
  'delegatorAddress',
  'recipientAddress',
  'autoClaimedRewards',
]);

function slimParams(params: unknown): unknown {
  if (params === null || typeof params !== 'object') return undefined;
  const { sender, receiver, token, maybeMsgTransfer } = params as Record<string, unknown>;
  return { sender, receiver, token, maybeMsgTransfer };
}

/** Spam airdrops pay thousands of addresses in one MultiSend: only the account's rows and one other are kept. */
function slimRows(rows: unknown): unknown {
  if (!Array.isArray(rows)) return rows;
  const list = rows as { address: string }[];
  const other = list.find((r) => r.address !== CRO_VALIDATOR_ACCOUNT);
  return [...list.filter((r) => r.address === CRO_VALIDATOR_ACCOUNT), ...(other ? [other] : [])];
}

function slimMessage(message: { type: string; content: Record<string, unknown> }): unknown {
  const content = Object.fromEntries(
    Object.entries(message.content)
      .filter(([key]) => CONTENT_KEYS.has(key))
      .map(([key, value]) => [key, key === 'inputs' || key === 'outputs' ? slimRows(value) : value]),
  );
  const params = slimParams(message.content.params);
  return { type: message.type, content: params === undefined ? content : { ...content, params } };
}

function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { result: Record<string, unknown>[]; pagination: unknown };
  const result = body.result.map((row) => ({
    blockHeight: row.blockHeight,
    blockTime: row.blockTime,
    hash: row.hash,
    success: row.success,
    fee: row.fee,
    feePayer: row.feePayer,
    messages: ((row.messages ?? []) as { type: string; content: Record<string, unknown> }[]).map(slimMessage),
  }));
  return { ...exchange, response: { ...exchange.response, body: { result, pagination: body.pagination } } };
}

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('crypto-org-explorer', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
  fetch: recorder.fetch,
});
const explorer = new CryptoOrgExplorer({ http, chain: CRONOS_POS, pageSize: PAGE_SIZE });
for (let page = 1; page <= PAGES; page++) {
  const read = await explorer.page(CRO_VALIDATOR_ACCOUNT, page, 'cronospos-history');
  console.warn(`page ${String(page)}: ${String(read.transactions.length)} tx, last ${String(read.last)}`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'crypto-org-explorer.json'), `${preciseJson(recorder.exchanges.map(trim), 2)}\n`);
console.warn('saved fixtures/crypto-org-explorer.json');

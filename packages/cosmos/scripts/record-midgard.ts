/**
 * Records the THORChain history fixture (Midgard, no key needed), ONCE: the newest page of a
 * public node operator's actions and the node's record of its recent deposits (their fees).
 * Transactions keep only the fields the adapter reads.
 * Run manually: `pnpm --filter @defigents/cosmos record-fixtures:midgard`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { CosmosLcd, MidgardApi, THORCHAIN, THORCHAIN_LCDS, THORCHAIN_MIDGARD, ThorchainHistory } from '../src/index.ts';
import { NODE_OPERATOR } from '../src/test-wallets.ts';

/** A node transaction: only its height, hash, time, code, message types and transfer events. */
function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { tx_response?: Record<string, unknown> } | null;
  const tx = body?.tx_response;
  if (!tx) return exchange;
  const messages = (tx.tx as { body: { messages: Record<string, unknown>[] } }).body.messages;
  const slim = {
    height: tx.height,
    txhash: tx.txhash,
    timestamp: tx.timestamp,
    code: tx.code,
    tx: { body: { messages: messages.map((m) => ({ '@type': m['@type'] })) } },
    events: (tx.events as { type: string }[]).filter((e) => e.type === 'transfer'),
  };
  return { ...exchange, response: { ...exchange.response, body: { tx_response: slim } } };
}

const node = THORCHAIN_LCDS[0];
if (!node) throw new Error('no endpoint');
const recorder = recordingFetch([]);
const gate = (id: string) => new ProviderGate(id, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 });
const history = new ThorchainHistory({
  id: 'thorchain-history',
  midgard: new MidgardApi(
    new HttpClient(gate(THORCHAIN_MIDGARD.id), { fetch: recorder.fetch, timeoutMs: 60_000 }),
    THORCHAIN_MIDGARD.url,
  ),
  lcd: new CosmosLcd(THORCHAIN, new HttpClient(gate(node.id), { fetch: recorder.fetch, timeoutMs: 60_000 }), node.url),
  backfillPages: 1,
});
const step = await history.syncStep({
  wallet: walletAddress('cosmos', NODE_OPERATOR),
  chain: THORCHAIN.chainId,
  known: () => Promise.resolve(new Set<string>()),
});
console.warn(`thorchain history: ${String(step.transactions.length)} tx`);
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'midgard-history.json'),
  `${preciseJson({ state: step.state, exchanges: recorder.exchanges.map(trim) }, 2)}\n`,
);
console.warn('saved fixtures/midgard-history.json');

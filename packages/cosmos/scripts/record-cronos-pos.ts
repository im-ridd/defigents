/**
 * Records the Cronos POS fixtures from a public LCD (no key needed), ONCE: balances, activity,
 * positions and staking yield of a public validator's own account, then one history step with
 * small pages. Transactions keep only the fields the adapters read.
 * Run manually: `pnpm --filter @defigents/cosmos record-fixtures:cronos-pos`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  CosmosActivity,
  CosmosBalances,
  CosmosHistory,
  CosmosLcd,
  CosmosPositions,
  CosmosStakingYields,
  CRONOS_POS,
  CRONOS_POS_LCDS,
} from '../src/index.ts';
import { CRO_VALIDATOR_ACCOUNT } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

/** Public keys are never read, and secret scanners take them for credentials: left out. */
function withoutKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'pub_key' && key !== 'consensus_pubkey')
      .map(([key, inner]) => [key, withoutKeys(inner)]),
  );
}

/** Only what the history reads: messages' types and transfer events. */
function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { tx_responses?: Record<string, unknown>[] } | null;
  if (!body?.tx_responses) return exchange;
  const slim = body.tx_responses.map((tx) => ({
    height: tx.height,
    txhash: tx.txhash,
    timestamp: tx.timestamp,
    code: tx.code,
    tx: {
      body: {
        messages: (tx.tx as { body: { messages: Record<string, unknown>[] } }).body.messages.map((m) => ({
          '@type': m['@type'],
        })),
      },
    },
    events: (tx.events as { type: string }[]).filter((e) => e.type === 'transfer'),
  }));
  return { ...exchange, response: { ...exchange.response, body: { tx_responses: slim } } };
}

const endpoint = CRONOS_POS_LCDS[0];
if (!endpoint) throw new Error('no endpoint');
const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate(endpoint.id, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
  fetch: recorder.fetch,
});
const lcd = new CosmosLcd(CRONOS_POS, http, endpoint.url);
const wallet = walletAddress('cosmos', CRO_VALIDATOR_ACCOUNT);
const chains = [CRONOS_POS.chainId];
const options = { id: 'cronospos-polkachu', lcd };

const balances = await new CosmosBalances(options).getBalances({ wallet, chains });
await new CosmosActivity(options).getActivity({ wallet, chains });
const positions = await new CosmosPositions(options).getPositions({ wallet, chains });
console.warn(`balances ${String(balances.balances.length)}, positions ${String(positions.positions.length)}`);
save('cronos-pos-account.json', withoutKeys([...recorder.exchanges]));

recorder.exchanges.length = 0;
const pools = await new CosmosStakingYields({ lcds: [lcd], nativePrice: () => Promise.resolve(undefined) }).getPools();
console.warn(`staking apr ${pools[0]?.apy ?? '?'}`);
save('cronos-pos-staking.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const history = new CosmosHistory({ id: 'cronospos-history', lcd, pageSize: 5, backfillPages: 1 });
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: CRONOS_POS.chainId, known });
console.warn(`history: ${String(first.transactions.length)} tx`);
save('cronos-pos-history.json', { state: first.state, exchanges: recorder.exchanges.map(trim) });

/**
 * Records the Cosmos Hub fixtures from a public LCD (no key needed), ONCE: balances, activity,
 * positions and staking yield of a public validator's own account, then two history steps with
 * small pages. Transactions keep only the fields the adapters read.
 * Run manually: `pnpm --filter @defigents/cosmos record-fixtures`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  COSMOS_HUB,
  COSMOS_HUB_LCDS,
  CosmosActivity,
  CosmosBalances,
  CosmosHistory,
  CosmosLcd,
  CosmosPositions,
  CosmosStakingYields,
  THORCHAIN,
  THORCHAIN_LCDS,
  ThorchainBonds,
} from '../src/index.ts';
import { NODE_OPERATOR, VALIDATOR_ACCOUNT } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

/** Only what the history reads: messages' types and transfer events. */
function trimTx(tx: Record<string, unknown>): unknown {
  const body = (tx.tx as { body: { messages: Record<string, unknown>[] } }).body;
  const events = (tx.events as { type: string }[]).filter((e) => e.type === 'transfer');
  return {
    height: tx.height,
    txhash: tx.txhash,
    timestamp: tx.timestamp,
    code: tx.code,
    tx: { body: { messages: body.messages.map((m) => ({ '@type': m['@type'] })) } },
    events,
  };
}

function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { tx_responses?: Record<string, unknown>[] } | null;
  if (!body?.tx_responses) return exchange;
  return { ...exchange, response: { ...exchange.response, body: { tx_responses: body.tx_responses.map(trimTx) } } };
}

const endpoint = COSMOS_HUB_LCDS[0];
if (!endpoint) throw new Error('no endpoint');
const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate(endpoint.id, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
  fetch: recorder.fetch,
});
const lcd = new CosmosLcd(COSMOS_HUB, http, endpoint.url);
const wallet = walletAddress('cosmos', VALIDATOR_ACCOUNT);
const chains = [COSMOS_HUB.chainId];
const options = { id: 'cosmoshub-polkachu', lcd };

const balances = await new CosmosBalances(options).getBalances({ wallet, chains });
const activity = await new CosmosActivity(options).getActivity({ wallet, chains });
const positions = await new CosmosPositions(options).getPositions({ wallet, chains });
console.warn(
  `balances ${String(balances.balances.length)}, active ${String(activity.active.length)}, positions ${String(positions.positions.length)}`,
);
save('polkachu-account.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const pools = await new CosmosStakingYields({ lcds: [lcd], nativePrice: () => Promise.resolve(undefined) }).getPools();
console.warn(`staking apr ${pools[0]?.apy ?? '?'}`);
save('polkachu-staking.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const history = new CosmosHistory({ id: 'cosmoshub-history', lcd, pageSize: 5, backfillPages: 1 });
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: COSMOS_HUB.chainId, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: COSMOS_HUB.chainId, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);
save('polkachu-history.json', { states: { first: first.state }, exchanges: recorder.exchanges.map(trim) });

// THORChain: a public node operator (bonded RUNE). The node list keeps only the nodes it bonds to.
const thorEndpoint = THORCHAIN_LCDS[0];
if (!thorEndpoint) throw new Error('no endpoint');
recorder.exchanges.length = 0;
const thorHttp = new HttpClient(new ProviderGate(thorEndpoint.id, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
  fetch: recorder.fetch,
  timeoutMs: 60_000,
});
const thorLcd = new CosmosLcd(THORCHAIN, thorHttp, thorEndpoint.url);
const bonds = new ThorchainBonds({ http: thorHttp, baseUrl: thorEndpoint.url });
const thorOptions = { id: 'thorchain-liquify', lcd: thorLcd, bonds };
const thorWallet = walletAddress('cosmos', NODE_OPERATOR);
const thorChains = [THORCHAIN.chainId];
const thorBalances = await new CosmosBalances(thorOptions).getBalances({ wallet: thorWallet, chains: thorChains });
await new CosmosActivity(thorOptions).getActivity({ wallet: thorWallet, chains: thorChains });
const thorPositions = await new CosmosPositions(thorOptions).getPositions({ wallet: thorWallet, chains: thorChains });
console.warn(
  `thorchain: balances ${String(thorBalances.balances.length)}, positions ${String(thorPositions.positions.length)}`,
);
const onlyMine = (exchange: RecordedExchange): RecordedExchange => {
  if (!exchange.request.url.endsWith('/thorchain/nodes')) return exchange;
  const nodes = exchange.response.body as {
    bond_providers?: { providers?: { bond_address: string }[] | null } | null;
  }[];
  const kept = nodes.filter(
    (n, i) => i < 2 || (n.bond_providers?.providers ?? []).some((p) => p.bond_address === NODE_OPERATOR),
  );
  const slim = kept.map((n) => {
    const { node_address, bond_providers } = n as { node_address: string; bond_providers: unknown };
    return { node_address, bond_providers };
  });
  return { ...exchange, response: { ...exchange.response, body: slim } };
};
save('liquify-thorchain.json', recorder.exchanges.map(onlyMine));

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeActivityProviderContract,
  describeBalanceProviderContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { cosmosChainOf, isValidCosmosAddress, moduleAddress } from './address.ts';
import { CosmosActivity, CosmosBalances, CosmosPositions } from './adapters.ts';
import { COSMOS_HUB, COSMOS_HUB_LCDS, THORCHAIN, THORCHAIN_LCDS } from './chain.ts';
import { afterPage, cosmosMovements, CosmosHistory, moduleAccounts } from './history.ts';
import { CosmosLcd, type CosmosTx } from './lcd.ts';
import { CosmosStakingYields } from './staking-yields.ts';
import { ThorchainBonds } from './thorchain.ts';
import { NODE_OPERATOR, VALIDATOR_ACCOUNT } from './test-wallets.ts';

function read(name: string): unknown {
  return parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));
}
const fixture = (name: string): RecordedExchange[] => read(name) as RecordedExchange[];

const BASE_URL = COSMOS_HUB_LCDS[0]?.url ?? '';
const lcd = (fetch: FetchFn, clock: Clock = new ManualClock()) =>
  new CosmosLcd(
    COSMOS_HUB,
    new HttpClient(new ProviderGate('polkachu', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    BASE_URL,
  );
const options = (fetch: FetchFn, clock: Clock) => ({ id: 'cosmoshub-polkachu', lcd: lcd(fetch, clock), clock });
const wallet = walletAddress('cosmos', VALIDATOR_ACCOUNT);
const chains = [COSMOS_HUB.chainId];
const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

describe('Cosmos addresses', () => {
  it('accepts accounts of our chains with a valid checksum and tells their chain', () => {
    expect(isValidCosmosAddress(VALIDATOR_ACCOUNT)).toBe(true);
    expect(isValidCosmosAddress(`${VALIDATOR_ACCOUNT.slice(0, -1)}q`)).toBe(false);
    // A validator's operator address is not an account.
    expect(isValidCosmosAddress('cosmosvaloper1qe2s0gguw2khnpfteqy8mhsh5qtmmujfa6fas9')).toBe(false);
    expect(cosmosChainOf(VALIDATOR_ACCOUNT)).toBe(COSMOS_HUB);
    expect(cosmosChainOf('thor1dheycdevq39qlkxs2a6wuuzyn4aqxhve4qxtxt')).toBe(THORCHAIN);
    expect(walletAddress('cosmos', VALIDATOR_ACCOUNT.toUpperCase()).address).toBe(VALIDATOR_ACCOUNT);
  });

  it("derives the SDK's module accounts", () => {
    expect(moduleAddress(COSMOS_HUB, 'bonded_tokens_pool')).toBe('cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh');
    expect(moduleAddress(COSMOS_HUB, 'distribution')).toBe('cosmos1jv65s3grqf6v6jl3dp4t6c9t9rk99cd88lyufl');
  });
});

describeBalanceProviderContract('CosmosBalances (Cosmos Hub)', {
  create: (fetch, clock) => new CosmosBalances(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [{ name: "a validator's own account", wallet, chains, fixtures: fixture('polkachu-account.json') }],
});

describeActivityProviderContract('CosmosActivity (Cosmos Hub)', {
  create: (fetch, clock) => new CosmosActivity(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'a used account',
      wallet,
      chains,
      fixtures: fixture('polkachu-account.json'),
      expectedActive: chains,
    },
  ],
});

describe('CosmosBalances and CosmosPositions', () => {
  it('counts free, delegated and unbonding coins in the balance', async () => {
    const fake: FetchFn = (url) => {
      if (url.includes('/by_denom'))
        return Promise.resolve(jsonResponse(200, { balance: { denom: 'uatom', amount: '100' } }));
      if (url.includes('/delegations/')) {
        return Promise.resolve(
          jsonResponse(200, {
            delegation_responses: [
              { delegation: { validator_address: 'v1' }, balance: { denom: 'uatom', amount: '2000' } },
            ],
          }),
        );
      }
      return Promise.resolve(
        jsonResponse(200, {
          unbonding_responses: [
            { validator_address: 'v1', entries: [{ completion_time: '2026-12-20T00:00:00Z', balance: '30' }] },
          ],
        }),
      );
    };
    const report = await new CosmosBalances(options(fake, new ManualClock())).getBalances({ wallet, chains });
    expect(report.balances[0]?.amount).toEqual({ raw: 2130n, decimals: 6 });
  });

  it('reads staking as a position: delegations by validator name, rewards to claim', async () => {
    const report = await new CosmosPositions(
      options(replayFetch(fixture('polkachu-account.json')), new ManualClock()),
    ).getPositions({ wallet, chains });
    expect(report.covered).toEqual(chains);
    const [position] = report.positions;
    expect(position).toMatchObject({ key: 'staking', kind: 'staking', protocol: 'cosmos-staking' });
    expect(position?.lines.map((l) => l.role)).toContain('staked');
    expect(position?.entries[0]?.name).toBe('Kraken03');
  });

  it('leaves other families and THORChain addresses alone', async () => {
    const report = await new CosmosBalances(options(replayFetch([]), new ManualClock())).getBalances({
      wallet: walletAddress('cosmos', 'thor1dheycdevq39qlkxs2a6wuuzyn4aqxhve4qxtxt'),
      chains: [THORCHAIN.chainId],
    });
    expect(report.covered).toEqual([]);
  });
});

describe('CosmosStakingYields', () => {
  it("gives the chain's staking rate as a pool the staking position matches", async () => {
    const pools = await new CosmosStakingYields({
      lcds: [lcd(replayFetch(fixture('polkachu-staking.json')))],
      nativePrice: () => Promise.resolve(undefined),
    }).getPools();
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ project: 'cosmos-staking', underlying: [COSMOS_HUB.native] });
    expect(Number(pools[0]?.apy)).toBeGreaterThan(5);
    expect(Number(pools[0]?.apy)).toBeLessThan(30);
  });
});

const ME = VALIDATOR_ACCOUNT;
const modules = moduleAccounts(COSMOS_HUB);
const OTHER = 'cosmos17vjrs2j2vsv2t6mtkg0ryxgu3qz3ny9xk04zzu';
const FEE_POOL = 'cosmos13pxn9n3qw79e03844rdadagmg0nshmwf7qvuye';
const BONDED = 'cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh';

let counter = 0;
function tx(messages: string[], transfers: [string, string, number, boolean][], code = 0): CosmosTx {
  counter++;
  return {
    height: String(1000 + counter),
    txhash: counter.toString(16).toUpperCase().padStart(64, '0'),
    timestamp: '2026-12-03T10:00:00Z',
    code,
    tx: { body: { messages: messages.map((m) => ({ '@type': m })) } },
    events: transfers.map(([sender, recipient, value, message]) => ({
      type: 'transfer',
      attributes: [
        { key: 'recipient', value: recipient },
        { key: 'sender', value: sender },
        { key: 'amount', value: `${String(value)}uatom` },
        ...(message ? [{ key: 'msg_index', value: '0' }] : []),
      ],
    })),
  };
}
const movements = (t: CosmosTx) => cosmosMovements(t, ME, COSMOS_HUB, modules, 'test');

describe('cosmosMovements', () => {
  it('a send: the coins out, the fee apart', () => {
    const result = movements(
      tx(
        ['/cosmos.bank.v1beta1.MsgSend'],
        [
          [ME, FEE_POOL, 5000, false],
          [ME, OTHER, 1_000_000, true],
        ],
      ),
    );
    expect(result).toMatchObject({ kind: 'send', fee: 5000n, counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: COSMOS_HUB.native, delta: -1_000_000n }]);
  });

  it('delegating moves nothing (the coins stay the wallet’s); the rewards paid out with it are a reward', () => {
    const delegate = movements(
      tx(
        ['/cosmos.staking.v1beta1.MsgDelegate'],
        [
          [ME, FEE_POOL, 4000, false],
          [ME, BONDED, 7_000_000, true],
        ],
      ),
    );
    expect(delegate).toMatchObject({ kind: 'stake', fee: 4000n, movements: [] });
    const withRewards = movements(
      tx(
        ['/cosmos.staking.v1beta1.MsgDelegate'],
        [
          [ME, FEE_POOL, 4000, false],
          [modules.distribution, ME, 1234, true],
          [ME, BONDED, 7_000_000, true],
        ],
      ),
    );
    expect(withRewards).toMatchObject({ kind: 'reward', counterparty: null });
    expect(withRewards.movements).toEqual([{ assetId: COSMOS_HUB.native, delta: 1234n }]);
  });

  it('coins received from someone else: no fee', () => {
    const result = movements(tx(['/cosmos.bank.v1beta1.MsgSend'], [[OTHER, ME, 250, true]]));
    expect(result).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
  });

  it('a failed transaction only costs the fee', () => {
    const result = movements(tx(['/cosmos.bank.v1beta1.MsgSend'], [[ME, FEE_POOL, 3000, false]], 5));
    expect(result).toMatchObject({ kind: 'failed', status: 'failed', fee: 3000n, movements: [] });
  });
});

describe('afterPage', () => {
  const at = (height: number): CosmosTx => ({ ...tx([], []), height: String(height) });
  it('reads the lowest block of a full page again with the next page', () => {
    const page = [at(30), at(20), at(10)];
    expect(afterPage(page, 3)).toEqual({ keep: [page[0], page[1]], cursor: 11 });
    expect(afterPage(page.slice(0, 2), 3)).toEqual({ keep: page.slice(0, 2), cursor: null });
  });
});

describe('CosmosHistory (recorded on Cosmos Hub)', () => {
  const recorded = read('polkachu-history.json') as { states: { first: string }; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const history = (fetch: FetchFn, clock: Clock) =>
    new CosmosHistory({ id: 'cosmoshub-history', lcd: lcd(fetch, clock), clock, pageSize: 5, backfillPages: 1 });

  it('reads the newest pages, then goes back; commissions are rewards, payments sends', async () => {
    const clock = new ManualClock(checkedAt);
    const adapter = history(replayFetch(recorded.exchanges), clock);
    const first = await adapter.syncStep({ wallet, chain: COSMOS_HUB.chainId, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.complete).toBe(false);
    const kinds = new Set(first.transactions.map((t) => t.kind));
    expect(kinds).toEqual(new Set(['reward', 'send']));
    for (const t of first.transactions.filter((t) => t.kind === 'reward')) {
      expect(t.movements[0]?.delta).toBeGreaterThan(0n);
    }
    const second = await adapter.syncStep({ wallet, chain: COSMOS_HUB.chainId, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
  });

  it('looks for new transactions once an hour, from a few blocks before the newest read', async () => {
    const urls: string[] = [];
    const empty: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(jsonResponse(200, { tx_responses: [] }));
    };
    const clock = new ManualClock(checkedAt + 3_600_000);
    await history(empty, clock).syncStep({
      wallet,
      chain: COSMOS_HUB.chainId,
      known: none,
      state: recorded.states.first,
    });
    const newest = (JSON.parse(recorded.states.first) as { newest: number }).newest;
    const queries = urls.map((u) => new URL(u).searchParams.get('query') ?? '');
    expect(queries[0]).toBe(`transfer.sender='${ME}' AND tx.height>${String(newest - 10)}`);
    expect(new URL(urls[0] ?? '').searchParams.get('order_by')).toBe('ORDER_BY_ASC');
  });
});

describe('THORChain', () => {
  const thorOptions = (fetch: FetchFn, clock: Clock) => {
    const url = THORCHAIN_LCDS[0]?.url ?? '';
    const http = new HttpClient(new ProviderGate('liquify', DEFAULT_GATE_POLICY, { clock }), { fetch });
    return {
      id: 'thorchain-liquify',
      lcd: new CosmosLcd(THORCHAIN, http, url),
      bonds: new ThorchainBonds({ http, baseUrl: url, clock }),
      clock,
    };
  };
  const operator = walletAddress('cosmos', NODE_OPERATOR);
  const thorChains = [THORCHAIN.chainId];

  describeBalanceProviderContract('CosmosBalances (THORChain)', {
    create: (fetch, clock) => new CosmosBalances(thorOptions(fetch, clock)),
    unsupportedChain: evmChainId(1),
    cases: [
      { name: 'a node operator', wallet: operator, chains: thorChains, fixtures: fixture('liquify-thorchain.json') },
    ],
  });

  it('counts RUNE bonded to nodes in the balance and shows the bond as a position', async () => {
    const options = thorOptions(replayFetch(fixture('liquify-thorchain.json')), new ManualClock());
    const report = await new CosmosBalances(options).getBalances({ wallet: operator, chains: thorChains });
    const positions = await new CosmosPositions(options).getPositions({ wallet: operator, chains: thorChains });
    const [bond] = positions.positions;
    expect(bond).toMatchObject({ key: 'bond', protocol: 'thor-bond', kind: 'staking' });
    const bonded = bond?.lines[0]?.amount.raw ?? 0n;
    expect(bonded).toBeGreaterThan(0n);
    // Free RUNE plus the bond.
    expect(report.balances[0]?.amount.raw).toBeGreaterThan(bonded);
  });
});

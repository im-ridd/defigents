import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeBalanceProviderContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { cosmosChainOf, isValidCosmosAddress } from './address.ts';
import { CosmosBalances, CosmosPositions } from './adapters.ts';
import { CRONOS_POS, CRONOS_POS_LCDS } from './chain.ts';
import { CosmosHistory } from './history.ts';
import { CosmosLcd } from './lcd.ts';
import { CosmosStakingYields } from './staking-yields.ts';
import { CRO_VALIDATOR_ACCOUNT } from './test-wallets.ts';

const read = (name: string): unknown =>
  parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));
const fixture = (name: string): RecordedExchange[] => read(name) as RecordedExchange[];
const lcd = (fetch: FetchFn, clock: Clock = new ManualClock()) =>
  new CosmosLcd(
    CRONOS_POS,
    new HttpClient(new ProviderGate('polkachu', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    CRONOS_POS_LCDS[0]?.url ?? '',
  );
const wallet = walletAddress('cosmos', CRO_VALIDATOR_ACCOUNT);
const chains = [CRONOS_POS.chainId];

describe('Cronos POS addresses', () => {
  it('recognises cro1 accounts by their prefix, with a valid checksum', () => {
    expect(isValidCosmosAddress(CRO_VALIDATOR_ACCOUNT)).toBe(true);
    expect(cosmosChainOf(CRO_VALIDATOR_ACCOUNT)?.chainId).toBe(CRONOS_POS.chainId);
    expect(isValidCosmosAddress(`${CRO_VALIDATOR_ACCOUNT.slice(0, -1)}q`)).toBe(false);
  });
});

describeBalanceProviderContract('CosmosBalances (Cronos POS)', {
  create: (fetch, clock) => new CosmosBalances({ id: 'cronospos-polkachu', lcd: lcd(fetch, clock), clock }),
  unsupportedChain: evmChainId(25),
  cases: [{ name: "a validator's own account", wallet, chains, fixtures: fixture('cronos-pos-account.json') }],
});

describe('Cronos POS staking', () => {
  it('counts staked CRO in the balance and shows the staking as a position', async () => {
    const options = { id: 'cronospos-polkachu', lcd: lcd(replayFetch(fixture('cronos-pos-account.json'))) };
    const report = await new CosmosBalances(options).getBalances({ wallet, chains });
    const positions = await new CosmosPositions(options).getPositions({ wallet, chains });
    const [staking] = positions.positions;
    expect(staking).toMatchObject({ key: 'staking', protocol: 'cro-staking', kind: 'staking', label: 'CRO staking' });
    const staked = staking?.lines[0]?.amount.raw ?? 0n;
    expect(staked).toBeGreaterThan(0n);
    expect(report.balances[0]).toMatchObject({ assetId: CRONOS_POS.native });
    expect(report.balances[0]?.amount.raw).toBeGreaterThan(staked);
  });

  it("reads the chain's staking rate", async () => {
    const yields = new CosmosStakingYields({
      lcds: [lcd(replayFetch(fixture('cronos-pos-staking.json')))],
      nativePrice: () => Promise.resolve(undefined),
    });
    const [pool] = await yields.getPools();
    expect(pool).toMatchObject({ poolId: 'cro-staking', chainId: CRONOS_POS.chainId, symbol: 'CRO' });
    expect(Number(pool?.apy)).toBeGreaterThan(1);
    expect(Number(pool?.apy)).toBeLessThan(20);
  });

  it('reads the history like Cosmos Hub, in CRO', async () => {
    const recorded = read('cronos-pos-history.json') as { state: string; exchanges: RecordedExchange[] };
    const { checkedAt } = JSON.parse(recorded.state) as { checkedAt: number };
    const clock = new ManualClock(checkedAt);
    const history = new CosmosHistory({
      id: 'cronospos-history',
      lcd: lcd(replayFetch(recorded.exchanges), clock),
      clock,
      pageSize: 5,
      backfillPages: 1,
    });
    const step = await history.syncStep({ wallet, chain: CRONOS_POS.chainId, known: () => Promise.resolve(new Set()) });
    expect(step.state).toBe(recorded.state);
    expect(step.transactions.length).toBeGreaterThan(0);
    for (const t of step.transactions) expect(t.feeAsset).toBe(CRONOS_POS.native);
  });
});

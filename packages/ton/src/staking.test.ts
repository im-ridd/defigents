import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TON_MAINNET } from './chain.ts';
import { TonPositions, TonStaking } from './staking.ts';
import { NOMINATOR } from './test-wallets.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/tonapi-nominator.json'), 'utf8'),
) as RecordedExchange[];
const staking = (fetch: FetchFn) =>
  new TonStaking({
    http: new HttpClient(new ProviderGate('tonapi', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
      preciseIntegers: true,
    }),
  });
const wallet = walletAddress('ton', NOMINATOR);

describe('TonPositions', () => {
  it('shows TON in nominator pools as a staking position, by pool name (recorded)', async () => {
    const report = await new TonPositions(staking(replayFetch(recorded))).getPositions({
      wallet,
      chains: [TON_MAINNET],
    });
    expect(report.covered).toEqual([TON_MAINNET]);
    const [position] = report.positions;
    expect(position).toMatchObject({ key: 'staking', protocol: 'ton-staking', kind: 'staking' });
    expect(position?.entries[0]?.name).toBe('Tonkeeper Queue #1');
    // The pool's own rate, from TonAPI's list of pools.
    expect(Number(position?.entries[0]?.apr)).toBeGreaterThan(1);
  });

  it('leaves out liquid staking pools: their jettons are in the balances already', async () => {
    const fetch: FetchFn = (url) =>
      Promise.resolve(
        url.includes('/nominator/')
          ? jsonResponse(200, {
              pools: [{ pool: '0:liquid', amount: 5, pending_deposit: 0, pending_withdraw: 0, ready_withdraw: 0 }],
            })
          : jsonResponse(200, {
              pools: [{ address: '0:liquid', name: 'Tonstakers', liquid_jetton_master: '0:jetton' }],
            }),
      );
    expect(await staking(fetch).nano(NOMINATOR)).toBe(0n);
  });
});

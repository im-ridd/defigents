import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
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
import { TRON_MAINNET, TRONGRID_GATE, trc20Token, TRX } from './chain.ts';
import { BLACK_HOLE, STAKER } from './test-wallets.ts';
import {
  ownedSun,
  TronGridAccounts,
  TronGridActivity,
  TronGridBalances,
  TronGridPositions,
  witnessName,
} from './trongrid.ts';

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

const http = (fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE }, { clock }), {
    fetch,
    preciseIntegers: true,
  });

const wallet = walletAddress('tron', BLACK_HOLE);
const recorded = fixture('trongrid-black-hole.json');
/** What it answers past the credits of a second (read with a key on 2026-12-24). */
const SUSPENDED = { Error: 'The user exceeds the frequency limit(500), and the query server is suspended for 30 s' };

describeBalanceProviderContract('TronGridBalances', {
  create: (fetch, clock) => new TronGridBalances({ http: http(fetch, clock), clock }),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'TRX and TRC-20 tokens of a public address', wallet, chains: [TRON_MAINNET], fixtures: recorded }],
});

describeActivityProviderContract('TronGridActivity', {
  create: (fetch, clock) => new TronGridActivity({ http: http(fetch, clock), clock }),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'an activated address',
      wallet,
      chains: [TRON_MAINNET],
      fixtures: recorded,
      expectedActive: [TRON_MAINNET],
    },
  ],
});

describe('TronGridBalances', () => {
  it('reads the recorded TRX and tokens with decimals read on chain', async () => {
    const report = await new TronGridBalances({ http: http(replayFetch(recorded), new ManualClock()) }).getBalances({
      wallet,
      chains: [TRON_MAINNET],
    });
    expect(report.covered).toEqual([TRON_MAINNET]);
    expect(report.balances.find((b) => b.assetId === TRX)?.amount.raw).toBeGreaterThan(0n);
    expect(report.balances.length).toBeGreaterThan(1);
  });

  it('counts staked and unstaking TRX as owned', () => {
    const sun = ownedSun({
      balance: 1_000_000,
      frozenV2: [{ amount: 5_000_000 }, {}],
      unfrozenV2: [{ unfreeze_amount: 2_000_000 }],
      frozen: [{ frozen_balance: 1n }],
      account_resource: { frozen_balance_for_energy: { frozen_balance: 3 } },
    });
    expect(sun).toBe(8_000_004n);
  });

  it('reports the chain as failed (not as a partial snapshot) while decimals are missing', async () => {
    const token = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
    const fetch: FetchFn = (url) =>
      Promise.resolve(
        url.includes('/v1/accounts/')
          ? jsonResponse(200, { data: [{ balance: 1, trc20: [{ [token]: '5' }] }], success: true })
          : jsonResponse(200, { constant_result: [] }),
      );
    const report = await new TronGridBalances({ http: http(fetch, new ManualClock()) }).getBalances({
      wallet,
      chains: [TRON_MAINNET],
    });
    expect(report.covered).toEqual([]);
    expect(report.failed[0]?.reason).toMatch(/decimals still to read for 1 tokens/);
  });

  it('knows the decimals of USDT without a contract call', async () => {
    const usdt = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
    let calls = 0;
    const fetch: FetchFn = () => {
      calls += 1;
      return Promise.resolve(jsonResponse(200, { data: [{ balance: 0, trc20: [{ [usdt]: '2500000' }] }] }));
    };
    const report = await new TronGridBalances({ http: http(fetch, new ManualClock()) }).getBalances({
      wallet,
      chains: [TRON_MAINNET],
    });
    expect(calls).toBe(1);
    expect(report.balances).toEqual([
      expect.objectContaining({ assetId: trc20Token(usdt), amount: { raw: 2_500_000n, decimals: 6 } }),
    ]);
  });
});

/**
 * TronGrid as measured with a key on 2026-12-24: 500 credits each second of the clock, an account
 * costs more than half of them, and past those it refuses every call for 30 seconds.
 */
function metered(clock: Clock, answer: FetchFn): { fetch: FetchFn; refused: string[] } {
  const refused: string[] = [];
  let second = 0;
  let spent = 0;
  let suspendedUntil = 0;
  const fetch: FetchFn = (url, init) => {
    const now = clock.now();
    const current = Math.floor(now / 1000);
    spent = (current === second ? spent : 0) + (url.includes('/v1/accounts/') ? 260 : 50);
    second = current;
    if (spent > 500 && now >= suspendedUntil) suspendedUntil = now + 30_000;
    if (now >= suspendedUntil) return answer(url, init);
    refused.push(url);
    return Promise.resolve(jsonResponse(429, SUSPENDED));
  };
  return { fetch, refused };
}

describe('TronGrid within its credits', () => {
  it('reads the balances and the staking position of a wallet in one second, never refused', async () => {
    const clock = new ManualClock();
    const { fetch, refused } = metered(clock, replayFetch(fixture('trongrid-staker.json')));
    const access = { http: http(fetch, clock), clock };
    const options = { ...access, accounts: new TronGridAccounts(access) };
    const request = { wallet: walletAddress('tron', STAKER), chains: [TRON_MAINNET] };
    const balances = await new TronGridBalances(options).getBalances(request);
    const staking = await new TronGridPositions(options).getPositions(request);
    expect(balances.covered).toEqual([TRON_MAINNET]);
    expect(staking.positions).toHaveLength(1);
    expect(refused).toEqual([]);
  });

  it('gives an account again for a few seconds only', async () => {
    const clock = new ManualClock();
    let calls = 0;
    const fetch: FetchFn = () => {
      calls += 1;
      return Promise.resolve(jsonResponse(200, { data: [{ balance: calls }] }));
    };
    const accounts = new TronGridAccounts({ http: http(fetch, clock), clock });
    expect(await accounts.read(STAKER)).toEqual({ balance: 1 });
    expect(await accounts.read(STAKER)).toEqual({ balance: 1 });
    expect(await accounts.read(BLACK_HOLE)).toEqual({ balance: 2 });
    clock.advance(10_000);
    expect(await accounts.read(BLACK_HOLE)).toEqual({ balance: 3 });
  });

  it('asks again once the 30-second suspension is over', async () => {
    const clock = new ManualClock();
    const suspendedUntil = clock.now() + 30_000;
    const fetch: FetchFn = () =>
      Promise.resolve(
        clock.now() < suspendedUntil ? jsonResponse(429, SUSPENDED) : jsonResponse(200, { data: [], success: true }),
      );
    const report = await new TronGridActivity({ http: http(fetch, clock), clock }).getActivity({
      wallet,
      chains: [TRON_MAINNET],
    });
    expect(report.checked).toEqual([TRON_MAINNET]);
  });
});

describe('TronGridPositions (ADR 0026)', () => {
  it('reads staking as a position: staked TRX, rewards to claim and the representatives voted for', async () => {
    const clock = new ManualClock();
    const report = await new TronGridPositions({
      http: http(replayFetch(fixture('trongrid-staker.json')), clock),
      clock,
    }).getPositions({ wallet: walletAddress('tron', STAKER), chains: [TRON_MAINNET] });
    expect(report.covered).toEqual([TRON_MAINNET]);
    const [position] = report.positions;
    expect(position).toMatchObject({ key: 'staking', kind: 'staking', protocol: 'tron-staking' });
    expect(position?.lines.find((l) => l.role === 'staked')?.amount.raw).toBeGreaterThan(0n);
    expect(position?.lines.find((l) => l.role === 'unclaimed')?.amount.raw).toBeGreaterThan(0n);
    expect(position?.entries.length).toBeGreaterThan(0);
    // Votes are whole TRX.
    expect((position?.entries[0]?.amount.raw ?? 1n) % 1_000_000n).toBe(0n);
  });

  it('gives no position to an account that stakes nothing', async () => {
    const clock = new ManualClock();
    const fetch: FetchFn = () => Promise.resolve(jsonResponse(200, { data: [{ balance: 5 }] }));
    const report = await new TronGridPositions({ http: http(fetch, clock), clock }).getPositions({
      wallet: walletAddress('tron', STAKER),
      chains: [TRON_MAINNET],
    });
    expect(report).toMatchObject({ positions: [], covered: [TRON_MAINNET] });
  });

  it('names representatives by their website', () => {
    expect(witnessName('https://www.binance.com/', 'T1')).toBe('binance.com');
    expect(witnessName('cryptoinnovationfund', 'T1')).toBe('cryptoinnovationfund');
    expect(witnessName('', 'T1')).toBe('T1');
  });
});

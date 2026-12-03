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
import { jettonToken, TON, TON_MAINNET } from './chain.ts';
import { TON_FOUNDATION } from './test-wallets.ts';
import { TonApiActivity, TonApiBalances } from './tonapi.ts';

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

const http = (fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate('tonapi', DEFAULT_GATE_POLICY, { clock }), { fetch, preciseIntegers: true });

const wallet = walletAddress('ton', TON_FOUNDATION);
const recorded = fixture('tonapi-foundation.json');

describeBalanceProviderContract('TonApiBalances', {
  create: (fetch, clock) => new TonApiBalances({ http: http(fetch, clock), clock }),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'TON and jettons of a public wallet', wallet, chains: [TON_MAINNET], fixtures: recorded }],
});

describeActivityProviderContract('TonApiActivity', {
  create: (fetch, clock) => new TonApiActivity({ http: http(fetch, clock), clock }),
  unsupportedChain: evmChainId(1),
  cases: [
    { name: 'an active wallet', wallet, chains: [TON_MAINNET], fixtures: recorded, expectedActive: [TON_MAINNET] },
  ],
});

describe('TonApiBalances', () => {
  it('reads TON and jettons with decimals, logos and spam verdicts', async () => {
    const report = await new TonApiBalances({ http: http(replayFetch(recorded), new ManualClock()) }).getBalances({
      wallet,
      chains: [TON_MAINNET],
    });
    expect(report.balances.find((b) => b.assetId === TON)?.amount.raw).toBeGreaterThan(0n);
    expect(report.assets.length).toBeGreaterThan(0);
    const [native, ...jettons] = report.assets;
    expect(native).toMatchObject({ assetId: TON, decimals: 9 });
    expect(native?.logoUrl?.startsWith('https://')).toBe(true);
    expect(jettons.every((a) => a.assetId.startsWith(`${TON_MAINNET}/jetton:`))).toBe(true);
    expect(report.assets.some((a) => a.spam === false)).toBe(true);
  });

  it('flags blacklisted jettons as spam and normalises their master address', async () => {
    const master = '0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe';
    const fetch: FetchFn = (url) => {
      if (url.endsWith('/jettons')) {
        const balances = [{ balance: '7', jetton: { address: master, decimals: 6, verification: 'blacklist' } }];
        return Promise.resolve(jsonResponse(200, { balances }));
      }
      // No nominator pools.
      if (url.endsWith('/pools')) return Promise.resolve(jsonResponse(200, { pools: [] }));
      return Promise.resolve(jsonResponse(200, { balance: 0, status: 'active' }));
    };
    const report = await new TonApiBalances({ http: http(fetch, new ManualClock()) }).getBalances({
      wallet,
      chains: [TON_MAINNET],
    });
    expect(report.assets).toEqual([expect.objectContaining({ assetId: jettonToken(master), spam: true })]);
  });

  it('treats a never-used address as inactive', async () => {
    const fetch: FetchFn = () => Promise.resolve(jsonResponse(200, { balance: 0, status: 'nonexist' }));
    const report = await new TonApiActivity({ http: http(fetch, new ManualClock()) }).getActivity({
      wallet,
      chains: [TON_MAINNET],
    });
    expect(report).toMatchObject({ active: [], checked: [TON_MAINNET] });
  });
});

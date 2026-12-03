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
import { heliusRpcUrl, SOLANA_MAINNET } from './chain.ts';
import { SolanaPositions, SolanaStakes } from './stake.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/helius-rpc-balances.json'), 'utf8'),
) as RecordedExchange[];
const stakes = (fetch: FetchFn) =>
  new SolanaStakes(
    new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
      preciseIntegers: true,
    }),
    heliusRpcUrl('test-key'),
  );
const wallet = walletAddress('solana', PUBLIC_SOLANA_WALLET);

describe('SolanaPositions', () => {
  it("shows the wallet's stake accounts as a staking position (recorded)", async () => {
    const report = await new SolanaPositions({
      id: 'solana-stake',
      stakes: stakes(replayFetch(recorded)),
    }).getPositions({ wallet, chains: [SOLANA_MAINNET] });
    expect(report.covered).toEqual([SOLANA_MAINNET]);
    const [position] = report.positions;
    expect(position).toMatchObject({ key: 'staking', protocol: 'solana-staking', kind: 'staking' });
    // Four small accounts, deactivated long ago: ready to withdraw.
    expect(position?.lines.find((l) => l.role === 'unstaking')?.amount.raw).toBe(4n * 2_282_881n);
  });

  it('tells active, activating and deactivating stake apart by epoch', async () => {
    const account = (pubkey: string, activation: string, deactivation: string, lamports: number) => ({
      pubkey,
      account: {
        lamports,
        data: {
          parsed: {
            type: 'delegated',
            info: {
              stake: { delegation: { voter: 'Vote1', activationEpoch: activation, deactivationEpoch: deactivation } },
            },
          },
        },
      },
    });
    const never = '18446744073709551615';
    const fetch: FetchFn = (_url, init) => {
      const body = typeof init.body === 'string' ? init.body : '{}';
      const { method } = JSON.parse(body) as { method: string };
      const result =
        method === 'getEpochInfo'
          ? { epoch: 800 }
          : [account('A', '700', never, 10), account('B', '800', never, 20), account('C', '700', '800', 40)];
      return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result }));
    };
    const accounts = await stakes(fetch).accounts(PUBLIC_SOLANA_WALLET);
    expect(accounts.map((a) => a.state)).toEqual(['active', 'activating', 'deactivating']);
  });
});

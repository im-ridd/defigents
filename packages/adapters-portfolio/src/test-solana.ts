import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type PositionProvider, type PositionReport } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { ManualClock, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_MAINNET, SOLANA_PUBLIC_RPC, SolanaAccounts } from '@defigents/solana';

/** What the tests of the readers of DeFi on Solana share (ADR 0046). */

export const fixture = (name: string): RecordedExchange[] =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../fixtures/${name}.json`), 'utf8')) as RecordedExchange[];

export const http = (fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate('test', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock: new ManualClock() }), {
    fetch,
  });

export const accounts = (fetch: FetchFn): SolanaAccounts =>
  new SolanaAccounts({ http: http(fetch), url: SOLANA_PUBLIC_RPC, clock: new ManualClock() });

/** An address of Solana's documentation; the fixtures come from other wallets, made anonymous. */
export const wallet = walletAddress('solana', 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');

export const read = (provider: PositionProvider): Promise<PositionReport> =>
  provider.getPositions({ wallet, chains: [SOLANA_MAINNET] });

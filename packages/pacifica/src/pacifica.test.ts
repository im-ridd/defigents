import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PACIFICA, PACIFICA_DEPOSITS, VenueRefusedError, type SignedAccountAction } from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  ProviderError,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  constantFetch,
  describeVenueAccountsContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { associatedTokenAccount, TOKEN_PROGRAMS } from '@defigents/solana';
import { describe, expect, it } from 'vitest';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PacificaApi,
  PacificaDeposits,
  PacificaExchange,
  PacificaVenueAccounts,
} from './index.ts';
import { DEPOSITS_SINCE, NO_ACCOUNT, PUBLIC_ACCOUNT, UNSIGNED_WITHDRAWAL } from './test-addresses.ts';

function exchangesOf(file: string): RecordedExchange[] {
  const fixture = parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', file), 'utf8')) as {
    exchanges: RecordedExchange[];
  };
  return fixture.exchanges;
}
const exchanges = exchangesOf('pacifica-accounts.json');
const recorded = replayFetch(exchanges);
const recordedDeposits = replayFetch(exchangesOf('pacifica-deposits.json'));

const API = 'https://api.pacifica.fi/api/v1';
/** Solana's clock sysvar, standing in for a trading key. */
const KEY = 'SysvarC1ock11111111111111111111111111111111';

function accounts(fetch: FetchFn, clock: Clock = new ManualClock()): PacificaVenueAccounts {
  const http = (answeredStatuses: readonly number[]): HttpClient =>
    new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
      fetch,
      answeredStatuses,
    });
  return new PacificaVenueAccounts({
    id: 'pacifica-accounts',
    network: 'mainnet',
    api: new PacificaApi({ http: http(PACIFICA_READ_STATUSES), network: 'mainnet' }),
    exchange: new PacificaExchange({ http: http(PACIFICA_REFUSAL_STATUSES), network: 'mainnet' }),
  });
}

/** An action signed at a time of its own, and how it goes out: the data next to the signature. */
function signed(type: string, data: Record<string, unknown>): SignedAccountAction {
  return { ...UNSIGNED_WITHDRAWAL, action: { type, data }, nonce: UNSIGNED_WITHDRAWAL.nonce + 1 };
}
const answered = (action: SignedAccountAction, path: string, status: number, body: unknown): FetchFn =>
  replayFetch([
    {
      request: {
        method: 'POST',
        url: `${API}${path}`,
        body: {
          ...(action.action.data as object),
          account: action.account,
          signature: action.signature,
          timestamp: action.nonce,
          expiry_window: (action.expiresAfter ?? 0) - action.nonce,
        },
      },
      response: { status, body },
    },
  ]);
const ok = (data: unknown) => ({ success: true, data, error: null, code: null });

const WITHDRAWAL = signed('withdraw', { amount: '5' });

describeVenueAccountsContract('PacificaVenueAccounts', {
  create: accounts,
  account: { address: PUBLIC_ACCOUNT, fetch: recorded },
  actions: {
    accepted: { signed: WITHDRAWAL, fetch: answered(WITHDRAWAL, '/account/withdraw', 200, ok(null)) },
    refused: { signed: UNSIGNED_WITHDRAWAL, fetch: recorded },
  },
  deposits: { address: PUBLIC_ACCOUNT, since: DEPOSITS_SINCE, fetch: recordedDeposits },
});

describe('PacificaVenueAccounts', () => {
  it('reads the account and its positions as recorded, priced at the mark', async () => {
    const overview = await accounts(recorded).overview(PUBLIC_ACCOUNT);
    expect(overview).toMatchObject({ spotQuote: '0', tradingKeys: null });
    expect(overview.positions.map((p) => [p.market, p.side])).toEqual([
      ['venue:pacifica/perp:ETH', 'long'],
      ['venue:pacifica/perp:HYPE', 'short'],
      ['venue:pacifica/perp:SOL', 'long'],
      ['venue:pacifica/perp:BTC', 'long'],
    ]);
    // Cross positions the account would survive at any price have no liquidation price.
    expect(overview.positions.map((p) => p.liquidationPrice !== null)).toEqual([false, true, false, false]);
  });

  it('reads the deposits credited from a moment on, and none for an address without an account', async () => {
    const venue = accounts(recordedDeposits);
    expect(await venue.deposits(PUBLIC_ACCOUNT, DEPOSITS_SINCE)).toEqual([
      { at: new Date(1_766_170_843_923), amount: '5000' },
      { at: new Date(1_766_171_843_923), amount: '15000' },
    ]);
    expect(await venue.deposits(PUBLIC_ACCOUNT, new Date(1_766_171_000_000))).toHaveLength(1);
    expect(await venue.deposits(NO_ACCOUNT, DEPOSITS_SINCE)).toEqual([]);
  });

  it('adds up like the venue: equity is the balance plus the open profit of the positions', async () => {
    const overview = await accounts(recorded).overview(PUBLIC_ACCOUNT);
    const balance = (exchanges[0]?.response.body as { data: { balance: string } }).data.balance;
    const profit = overview.positions.reduce((sum, p) => sum + Number(p.unrealizedPnl), 0);
    // The account and the prices were read a second apart: a few dollars on 20,000.
    expect(Math.abs(Number(balance) + profit - Number(overview.equity))).toBeLessThan(10);
  });

  it('takes the leverage the account chose, the highest of the market where it chose none', async () => {
    const price = (symbol: string) => ({ symbol, mark: '100', volume_24h: '1', timestamp: 1 });
    const market = (symbol: string, max_leverage: number) => ({
      symbol,
      max_leverage,
      tick_size: '1',
      lot_size: '0.01',
      min_order_size: '10',
      instrument_type: 'perpetual',
    });
    const position = (symbol: string) => ({
      symbol,
      side: 'bid',
      amount: '2',
      entry_price: '90.5',
      liquidation_price: null,
    });
    const reading = (url: string, data: unknown): RecordedExchange => ({
      request: { method: 'GET', url: `${API}${url}` },
      response: { status: 200, body: ok(data) },
    });
    const fetch = replayFetch([
      reading(`/account?account=${KEY}`, {
        balance: '40',
        positions_count: 2,
        account_equity: '50',
        available_to_withdraw: '10',
        total_margin_used: '40',
      }),
      reading(`/positions?account=${KEY}`, [position('SOL'), position('BTC')]),
      reading('/info/prices', [price('SOL'), price('BTC')]),
      reading(`/account/settings?account=${KEY}`, {
        margin_settings: [{ symbol: 'SOL', isolated: true, leverage: 3 }],
      }),
      reading('/info', [market('SOL', 20), market('BTC', 50)]),
    ]);
    const { positions } = await accounts(fetch).overview(KEY);
    expect(positions).toEqual([
      expect.objectContaining({ leverage: 3, value: '200', unrealizedPnl: '19', liquidationPrice: null }),
      expect.objectContaining({ leverage: 50 }),
    ]);
  });

  it('is empty for an address that never deposited, and not for one it could not read', async () => {
    expect(await accounts(recorded).overview(NO_ACCOUNT)).toEqual({
      equity: '0',
      withdrawable: '0',
      marginUsed: '0',
      spotQuote: '0',
      positions: [],
      tradingKeys: null,
    });
    await expect(accounts(constantFetch(404, { error: 'no such page' })).overview(NO_ACCOUNT)).rejects.toBeInstanceOf(
      ProviderError,
    );
  });
});

describe('account actions', () => {
  it.each([
    ['bind_agent_wallet', '/agent/bind', { agent_wallet: KEY }, null],
    ['revoke_agent_wallet', '/agent/revoke', { agent_wallet: KEY }, { success: false }],
    ['add_agent_whitelisted_ip', '/agent/ip_whitelist/add', { agent_wallet: KEY, ip_address: '203.0.113.7' }, null],
    ['set_agent_ip_whitelist_enabled', '/agent/ip_whitelist/toggle', { agent_wallet: KEY, enabled: true }, null],
  ])('posts %s where the exchange takes it', async (type, path, data, answer) => {
    const action = signed(type, data);
    await accounts(answered(action, path, 200, ok(answer))).submitAccountAction(action);
  });

  it('accepts a trading key only once its address limit is in force', async () => {
    const check = signed('list_agent_ip_whitelist', { api_agent_key: KEY });
    const listed = (whitelisted_ips: string[], enabled: boolean, api_agent_key = KEY) =>
      accounts(
        answered(check, '/agent/ip_whitelist/list', 200, ok({ api_agent_key, whitelisted_ips, metadata: { enabled } })),
      ).submitAccountAction(check);
    await listed(['203.0.113.7'], true);
    await expect(listed(['203.0.113.7'], false)).rejects.toBeInstanceOf(VenueRefusedError);
    await expect(listed([], true)).rejects.toBeInstanceOf(VenueRefusedError);
    await expect(listed(['203.0.113.7'], true, NO_ACCOUNT)).rejects.toBeInstanceOf(VenueRefusedError);
  });

  it('never shows the address of the server a refusal quotes', async () => {
    const quoting = (error: string) =>
      accounts(constantFetch(403, { success: false, data: null, error, code: 403 })).submitAccountAction(WITHDRAWAL);
    await expect(quoting('IP address 203.0.113.7 is not whitelisted')).rejects.toThrow(
      'IP address this address is not whitelisted',
    );
    await expect(quoting('request from 2001:db8::1 refused')).rejects.toThrow('request from this address refused');
  });

  it('sends each action once: a lost answer is never asked again', async () => {
    let calls = 0;
    const silent: FetchFn = () => {
      calls += 1;
      return Promise.reject(new TypeError('socket closed'));
    };
    await expect(accounts(silent).submitAccountAction(WITHDRAWAL)).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(1);
  });

  it('refuses to post what it does not know', async () => {
    const transfer = signed('transfer_funds', { amount: '5' });
    await expect(accounts(recorded).submitAccountAction(transfer)).rejects.toMatchObject({ reason: 'unsupported' });
    const evm = { ...WITHDRAWAL, signature: { r: '0x1', s: '0x2', v: 27 } };
    await expect(accounts(recorded).submitAccountAction(evm)).rejects.toBeInstanceOf(TypeError);
  });
});

describe('PacificaDeposits', () => {
  it('writes the call of the exchange program for the amount asked', async () => {
    const call = await new PacificaDeposits().call(KEY, { kind: 'deposit', amount: 15_000_000n });
    if (call.family !== 'solana') throw new Error('a Solana call');
    const [deposit] = call.instructions;
    expect([call.instructions.length, call.lookupTables, deposit?.program]).toEqual([
      1,
      [],
      PACIFICA_DEPOSITS.mainnet?.bridge,
    ]);
    expect(Buffer.from(deposit?.data ?? '', 'base64').toString('hex')).toBe('f223c68952e1f2b6c0e1e40000000000');
    expect(deposit?.accounts.map((a) => (a.writable ? 'w' : 'r') + (a.signer ? 's' : ''))).toEqual([
      'ws',
      'w',
      'w',
      'w',
      'r',
      'r',
      'r',
      'r',
      'r',
      'r',
    ]);
    // As in deposits seen on the chain on 2026-12-25, and as the signer lists them.
    expect(deposit?.accounts.map((a) => a.address)).toEqual([
      KEY,
      associatedTokenAccount(KEY, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', TOKEN_PROGRAMS[0]),
      '9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY',
      '72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      '11111111111111111111111111111111',
      '2cPFdP7ADcdQE2rG9BqASYAVosZv3PX5yCyTdYCfGq8V',
      'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH',
    ]);
  });

  it('serves Pacifica on the mainnet, and nothing under what the exchange credits', async () => {
    const deposits = new PacificaDeposits();
    expect([deposits.venue, deposits.network]).toEqual([PACIFICA, 'mainnet']);
    for (const move of [
      { kind: 'deposit', amount: 9_999_999n },
      { kind: 'withdraw', amount: 15_000_000n },
      { kind: 'trading-key', address: null },
    ] as const) {
      await expect(deposits.call(KEY, move)).rejects.toBeInstanceOf(VenueRefusedError);
    }
  });
});

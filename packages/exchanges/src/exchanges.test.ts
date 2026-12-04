import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cexAssetId, type ExchangeId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { BinancePrices, BinanceReader } from './binance.ts';
import { BybitPrices, BybitReader } from './bybit.ts';
import type { ExchangePrices } from './common.ts';
import { OkxPrices, OkxReader } from './okx.ts';

/**
 * Private answers are built from each exchange's API documentation (recording them would store the
 * user's balances). Each fake checks the request is signed the way the documentation says.
 */
const NOW = Date.UTC(2026, 11, 4, 9, 8, 57, 715);
const credentials = { apiKey: 'test-key', secret: 'test-secret', passphrase: 'test-passphrase' };
const http = (fetch: FetchFn, service = 'exchange') =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock: new ManualClock(NOW) }), { fetch });
const clock = new ManualClock(NOW);

type Check = (url: URL, init: RequestInit) => void;
function fakeApi(answers: Record<string, unknown>, check: Check): { fetch: FetchFn; paths: string[] } {
  const paths: string[] = [];
  const fetch: FetchFn = (url, init) => {
    const parsed = new URL(url);
    paths.push(parsed.pathname + (parsed.searchParams.get('category') ?? ''));
    check(parsed, init);
    const category = parsed.searchParams.get('category');
    const key = category === null ? parsed.pathname : `${parsed.pathname}?${category}`;
    const answer = answers[key];
    return Promise.resolve(answer === undefined ? jsonResponse(404, {}) : jsonResponse(200, answer));
  };
  return { fetch, paths };
}
const header = (init: RequestInit, name: string): string | undefined =>
  (init.headers as Record<string, string> | undefined)?.[name];
const hmac = (text: string, encoding: 'hex' | 'base64') =>
  createHmac('sha256', credentials.secret).update(text).digest(encoding);

describe('BinanceReader', () => {
  const signed: Check = (url, init) => {
    const query = url.search.slice(1).split('&signature=')[0] ?? '';
    expect(url.searchParams.get('timestamp')).toBe(String(NOW));
    expect(url.searchParams.get('signature')).toBe(hmac(query, 'hex'));
    expect(header(init, 'X-MBX-APIKEY')).toBe('test-key');
  };

  it('reads the restrictions of the key', async () => {
    const api = fakeApi(
      {
        '/sapi/v1/account/apiRestrictions': {
          ipRestrict: false,
          createTime: 1698645219000,
          enableReading: true,
          enableWithdrawals: false,
          enableInternalTransfer: false,
          enableMargin: false,
          enableFutures: false,
          permitsUniversalTransfer: false,
          enableVanillaOptions: false,
          enableFixApiTrade: false,
          enableFixReadOnly: true,
          enableSpotAndMarginTrading: false,
          enablePortfolioMarginTrading: false,
        },
      },
      signed,
    );
    expect(await new BinanceReader({ http: http(api.fetch), clock }).permissions(credentials)).toEqual({
      read: true,
      trade: false,
      withdraw: false,
    });
  });

  it('adds up spot, funding and Simple Earn, not counting LD tokens twice', async () => {
    const api = fakeApi(
      {
        '/api/v3/account': {
          balances: [
            { asset: 'BTC', free: '4723846.89208129', locked: '0.00000000' },
            { asset: 'LDUSDT', free: '75.46000000', locked: '0.00000000' },
            { asset: 'LDO', free: '3', locked: '1' },
          ],
        },
        '/sapi/v1/asset/get-funding-asset': [
          { asset: 'USDT', free: '1', locked: '0', freeze: '0', withdrawing: '0', btcValuation: '0.00000091' },
        ],
        '/sapi/v1/simple-earn/flexible/position': { rows: [{ asset: 'USDT', totalAmount: '75.46000000' }], total: 1 },
        '/sapi/v1/simple-earn/locked/position': { rows: [{ asset: 'AXS', amount: '122.09202928' }], total: 1 },
      },
      signed,
    );
    const holdings = await new BinanceReader({ http: http(api.fetch), clock }).holdings(credentials);
    expect(holdings).toEqual([
      { symbol: 'USDT', place: 'earn', amount: '75.46' },
      { symbol: 'AXS', place: 'earn', amount: '122.09202928' },
      { symbol: 'BTC', place: 'spot', amount: '4723846.89208129' },
      { symbol: 'LDO', place: 'spot', amount: '4' },
      { symbol: 'USDT', place: 'spot', amount: '1' },
    ]);
  });
});

describe('BybitReader', () => {
  const signed: Check = (url, init) => {
    const query = url.search.slice(1);
    expect(header(init, 'X-BAPI-TIMESTAMP')).toBe(String(NOW));
    expect(header(init, 'X-BAPI-SIGN')).toBe(hmac(`${String(NOW)}test-key10000${query}`, 'hex'));
  };
  const ok = (result: unknown) => ({ retCode: 0, retMsg: 'OK', result, retExtInfo: {}, time: NOW });

  it('tells a key that can withdraw', async () => {
    const key = (wallet: string[], readOnly: number) =>
      ok({ readOnly, permissions: { ContractTrade: [], Spot: [], Wallet: wallet, Options: [], Earn: ['Earn'] } });
    const readOnly = fakeApi({ '/v5/user/query-api': key(['AccountTransfer', 'SubMemberTransfer'], 1) }, signed);
    expect(await new BybitReader({ http: http(readOnly.fetch), clock }).permissions(credentials)).toEqual({
      read: true,
      trade: false,
      withdraw: false,
    });
    const withdraw = fakeApi({ '/v5/user/query-api': key(['AccountTransfer', 'Withdraw'], 0) }, signed);
    expect((await new BybitReader({ http: http(withdraw.fetch), clock }).permissions(credentials)).withdraw).toBe(true);
  });

  it('adds up the unified and funding accounts and Earn; Earn it cannot read does not stop it', async () => {
    const api = fakeApi(
      {
        '/v5/account/wallet-balance': ok({
          list: [{ accountType: 'UNIFIED', coin: [{ coin: 'BTC', walletBalance: '0.5', equity: '0.5' }] }],
        }),
        '/v5/asset/transfer/query-account-coins-balance': ok({
          accountType: 'FUND',
          balance: [{ coin: 'USDC', transferBalance: '0', walletBalance: '12', bonus: '' }],
        }),
        '/v5/earn/position?FlexibleSaving': ok({ list: [{ coin: 'USDT', productId: '428', amount: '100' }] }),
        '/v5/earn/position?OnChain': { retCode: 180001, retMsg: 'not allowed', result: {} },
      },
      signed,
    );
    const holdings = await new BybitReader({ http: http(api.fetch), clock }).holdings(credentials);
    expect(holdings).toEqual([
      { symbol: 'BTC', place: 'spot', amount: '0.5' },
      { symbol: 'USDC', place: 'spot', amount: '12' },
      { symbol: 'USDT', place: 'earn', amount: '100' },
    ]);
  });

  it('marks a refused key as such', async () => {
    const api = fakeApi(
      { '/v5/user/query-api': { retCode: 10003, retMsg: 'API key is invalid.', result: {} } },
      signed,
    );
    await expect(new BybitReader({ http: http(api.fetch), clock }).permissions(credentials)).rejects.toMatchObject({
      kind: 'auth',
    });
  });
});

describe('OkxReader', () => {
  const signed: Check = (url, init) => {
    const timestamp = '2026-12-04T09:08:57.715Z';
    expect(header(init, 'OK-ACCESS-TIMESTAMP')).toBe(timestamp);
    expect(header(init, 'OK-ACCESS-PASSPHRASE')).toBe('test-passphrase');
    expect(header(init, 'OK-ACCESS-SIGN')).toBe(hmac(`${timestamp}GET${url.pathname}${url.search}`, 'base64'));
  };
  const ok = (data: unknown) => ({ code: '0', msg: '', data });

  it('reads the permissions of the key', async () => {
    const api = fakeApi(
      { '/api/v5/account/config': ok([{ perm: 'read_only,withdraw,trade', uid: '44705892343619584' }]) },
      signed,
    );
    expect(await new OkxReader({ http: http(api.fetch), clock }).permissions(credentials)).toEqual({
      read: true,
      trade: true,
      withdraw: true,
    });
  });

  it('adds up trading, funding, savings and on-chain earn', async () => {
    const api = fakeApi(
      {
        '/api/v5/account/balance': ok([
          { totalEq: '5000', details: [{ ccy: 'USDT', eq: '4992.890093622894', cashBal: '4992.89' }] },
        ]),
        '/api/v5/asset/balances': ok([{ availBal: '37.11827078', bal: '37.11827078', ccy: 'ETH', frozenBal: '0' }]),
        '/api/v5/finance/savings/balance': ok([{ ccy: 'USDT', amt: '11.0010737453457821', earnings: '0.001' }]),
        '/api/v5/finance/staking-defi/orders-active': ok([
          { ordId: '2413499', ccy: 'DOT', state: '1', investData: [{ ccy: 'DOT', amt: '2' }] },
        ]),
      },
      signed,
    );
    const holdings = await new OkxReader({ http: http(api.fetch), clock }).holdings(credentials);
    expect(holdings).toEqual([
      { symbol: 'USDT', place: 'spot', amount: '4992.890093622894' },
      { symbol: 'ETH', place: 'spot', amount: '37.11827078' },
      { symbol: 'USDT', place: 'earn', amount: '11.0010737453457821' },
      { symbol: 'DOT', place: 'earn', amount: '2' },
    ]);
  });

  it('needs the passphrase, and marks the key errors (501xx) as a refused key', async () => {
    const reader = (fetch: FetchFn) => new OkxReader({ http: http(fetch), clock });
    await expect(
      reader(fakeApi({}, () => undefined).fetch).permissions({ apiKey: 'k', secret: 's' }),
    ).rejects.toMatchObject({
      kind: 'auth',
    });
    const refused = fakeApi(
      { '/api/v5/account/config': { code: '50111', msg: 'Invalid OK-ACCESS-KEY', data: [] } },
      signed,
    );
    await expect(reader(refused.fetch).permissions(credentials)).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('exchange tickers (recorded)', () => {
  const recorded = (exchange: ExchangeId) =>
    parsePreciseJson(
      readFileSync(resolve(import.meta.dirname, `../fixtures/${exchange}-tickers.json`), 'utf8'),
    ) as RecordedExchange[];
  const cases: [ExchangeId, (fetch: FetchFn) => ExchangePrices][] = [
    ['binance', (fetch) => new BinancePrices({ http: http(fetch) })],
    ['bybit', (fetch) => new BybitPrices({ http: http(fetch) })],
    ['okx', (fetch) => new OkxPrices({ http: http(fetch) })],
  ];

  it.each(cases)(
    '%s: its coins at its own USDT price, USDT at one dollar, nothing for other exchanges',
    async (exchange, create) => {
      const provider = create(replayFetch(recorded(exchange)));
      const report = await provider.getPrices({
        assets: [
          cexAssetId(exchange, 'BTC'),
          cexAssetId(exchange, 'USDT'),
          cexAssetId(exchange, 'NOPE'),
          cexAssetId('htx', 'BTC'),
        ],
      });
      const prices = new Map(report.prices.map((p) => [p.assetId, p.usd]));
      expect(Number(prices.get(cexAssetId(exchange, 'BTC')))).toBeGreaterThan(1000);
      expect(prices.get(cexAssetId(exchange, 'USDT'))).toBe('1');
      expect(prices.size).toBe(2);
    },
  );
});

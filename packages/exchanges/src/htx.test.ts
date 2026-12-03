import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cexAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderError, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HtxPrices, HtxReader, htxSignedUrl } from './htx.ts';

const credentials = { apiKey: 'e2xxxxxx-99xxxxxx-84xxxxxx-7xxxx', secret: 'b0xxxxxx-c6xxxxxx-94xxxxxx-dxxxx' };
const NOW = Date.UTC(2017, 4, 11, 15, 19, 30);
const http = (fetch: FetchFn) =>
  new HttpClient(new ProviderGate('htx', DEFAULT_GATE_POLICY, { clock: new ManualClock(NOW) }), { fetch });

describe('htxSignedUrl', () => {
  it('signs the sorted, encoded parameters with the method, host and path (signature v2)', () => {
    const url = new URL(htxSignedUrl('/v1/order/orders', { 'order-id': '1234567890' }, credentials, new Date(NOW)));
    const query = url.search.slice(1).split('&Signature=')[0] ?? '';
    // The documentation's own example of the text before signing.
    expect(query).toBe(
      'AccessKeyId=e2xxxxxx-99xxxxxx-84xxxxxx-7xxxx&SignatureMethod=HmacSHA256&SignatureVersion=2&Timestamp=2017-05-11T15%3A19%3A30&order-id=1234567890',
    );
    const expected = createHmac('sha256', credentials.secret)
      .update(`GET\napi.huobi.pro\n/v1/order/orders\n${query}`)
      .digest('base64');
    expect(url.searchParams.get('Signature')).toBe(expected);
  });
});

/** Fake private API answering like the documentation's examples, by path. */
function privateApi(answers: Record<string, unknown>): { fetch: FetchFn; paths: string[] } {
  const paths: string[] = [];
  const fetch: FetchFn = (url) => {
    const { pathname, searchParams } = new URL(url);
    paths.push(pathname);
    expect(searchParams.get('Signature')).toBeTruthy();
    const answer = answers[pathname];
    return Promise.resolve(answer === undefined ? jsonResponse(404, {}) : jsonResponse(200, answer));
  };
  return { fetch, paths };
}

const uid = { code: 200, data: 63628520 };
const key = (permission: string) => ({
  code: 200,
  message: 'success',
  data: [{ accessKey: credentials.apiKey, note: 'test', permission, ipAddresses: '', validDays: -1, status: 'normal' }],
  ok: true,
});

describe('HtxReader', () => {
  it('reads what the key may do', async () => {
    const readOnly = privateApi({ '/v2/user/uid': uid, '/v2/user/api-key': key('readOnly') });
    expect(await new HtxReader({ http: http(readOnly.fetch) }).permissions(credentials)).toEqual({
      read: true,
      trade: false,
      withdraw: false,
    });
    const all = privateApi({ '/v2/user/uid': uid, '/v2/user/api-key': key('readOnly,trade,withdraw') });
    expect(await new HtxReader({ http: http(all.fetch) }).permissions(credentials)).toEqual({
      read: true,
      trade: true,
      withdraw: true,
    });
  });

  it('adds up the balances of every account, Earn apart, points and debts left out', async () => {
    const api = privateApi({
      '/v1/account/accounts': {
        status: 'ok',
        data: [
          { id: 1, type: 'spot', subtype: '', state: 'working' },
          { id: 2, type: 'deposit-earning', subtype: '', state: 'working' },
          { id: 3, type: 'point', subtype: '', state: 'working' },
          { id: 4, type: 'margin', subtype: 'btcusdt', state: 'working' },
        ],
      },
      '/v1/account/accounts/1/balance': {
        status: 'ok',
        data: {
          id: 1,
          type: 'spot',
          state: 'working',
          list: [
            { currency: 'usdt', type: 'trade', balance: '91.850043797676510303', 'seq-num': '477' },
            { currency: 'usdt', type: 'frozen', balance: '8.149956202323489697', 'seq-num': '477' },
            { currency: 'btc', type: 'trade', balance: '0', 'seq-num': '1' },
          ],
        },
      },
      '/v1/account/accounts/2/balance': {
        status: 'ok',
        data: { id: 2, list: [{ currency: 'usdt', type: 'trade', balance: '250', 'seq-num': '3' }] },
      },
      '/v1/account/accounts/3/balance': { status: 'ok', data: { id: 3, list: [] } },
      '/v1/account/accounts/4/balance': {
        status: 'ok',
        data: {
          id: 4,
          list: [
            { currency: 'btc', type: 'trade', balance: '0.5', 'seq-num': '9' },
            { currency: 'usdt', type: 'loan', balance: '-1000', 'seq-num': '9' },
          ],
        },
      },
    });
    const holdings = await new HtxReader({ http: http(api.fetch) }).holdings(credentials);
    expect(holdings).toEqual([
      { symbol: 'USDT', place: 'spot', amount: '100' },
      { symbol: 'USDT', place: 'earn', amount: '250' },
      { symbol: 'BTC', place: 'spot', amount: '0.5' },
    ]);
    expect(api.paths).not.toContain('/v1/account/accounts/3/balance');
  });

  it('tells a refused key from other failures, without the exchange message', async () => {
    const refused = privateApi({
      '/v1/account/accounts': {
        status: 'error',
        'err-code': 'api-signature-not-valid',
        'err-msg': 'Signature not valid: Incorrect Access key [Access key错误]',
        data: null,
      },
    });
    const error = await new HtxReader({ http: http(refused.fetch) }).holdings(credentials).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: 'auth' });
    expect((error as Error).message).not.toContain('Incorrect');
  });
});

describe('HtxPrices', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/htx-tickers.json'), 'utf8'),
  ) as RecordedExchange[];

  it("prices HTX's coins from its own tickers, USDT at one dollar (recorded)", async () => {
    const report = await new HtxPrices({ http: http(replayFetch(recorded)) }).getPrices({
      assets: [
        cexAssetId('htx', 'BTC'),
        cexAssetId('htx', 'USDT'),
        cexAssetId('htx', 'NOPE'),
        cexAssetId('okx', 'BTC'),
      ],
    });
    const prices = new Map(report.prices.map((p) => [p.assetId, p.usd]));
    expect(Number(prices.get(cexAssetId('htx', 'BTC')))).toBeGreaterThan(1000);
    expect(prices.get(cexAssetId('htx', 'USDT'))).toBe('1');
    expect(prices.has(cexAssetId('htx', 'NOPE'))).toBe(false);
    expect(prices.has(cexAssetId('okx', 'BTC'))).toBe(false);
  });
});

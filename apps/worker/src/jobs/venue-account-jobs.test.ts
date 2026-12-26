import {
  decimal,
  HYPERLIQUID,
  IMPERIAL,
  PACIFICA,
  perpAssetId,
  VenueRefusedError,
  type SignedAccountAction,
  type VenueAccountOverview,
  type Instrument,
  type VenueAccounts,
  type VenueCandleRequest,
} from '@defigents/core';
import { readVenueMarketsResult } from '@defigents/jobs';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { readVenueAccount, readVenueCandles, readVenueMarkets, submitVenueAction } from './venue-account-jobs.ts';

const ACCOUNT = '0x00000000000000000000000000000000000000aa';
const signed = {
  account: ACCOUNT,
  action: { type: 'withdraw3', amount: '10' },
  nonce: 1_797_336_000_000,
  signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 27 },
  expiresAfter: null,
};

function venue(network: 'mainnet' | 'testnet', submit: (signed: SignedAccountAction) => Promise<void>): VenueAccounts {
  const overview: VenueAccountOverview = {
    equity: decimal('120.5'),
    withdrawable: decimal('100'),
    marginUsed: decimal('20.5'),
    spotQuote: decimal('0'),
    positions: [
      {
        market: perpAssetId(HYPERLIQUID, 'BTC'),
        side: 'long',
        size: decimal('0.001'),
        entryPrice: decimal('90000'),
        value: decimal('91'),
        unrealizedPnl: decimal('1'),
        leverage: 3,
        liquidationPrice: null,
      },
    ],
    tradingKeys: [{ name: 'defigents', address: `0x${'b'.repeat(40)}`, validUntil: new Date(1_800_000_000_000) }],
  };
  return {
    id: `test-${network}`,
    venue: HYPERLIQUID,
    network,
    overview: () => Promise.resolve(overview),
    valueHistory: () => Promise.resolve([]),
    deposits: () => Promise.resolve([]),
    submitAccountAction: submit,
  };
}

describe('venue account jobs', () => {
  it('posts to the adapter of the network asked, and passes a refusal back as the answer', async () => {
    const sent: string[] = [];
    const accounts = [
      venue('mainnet', () => Promise.reject(new Error('wrong network'))),
      venue('testnet', (action) => {
        sent.push(String(action.nonce));
        return Promise.resolve();
      }),
    ];
    const data = { venue: HYPERLIQUID, network: 'testnet', ...signed };
    expect(await submitVenueAction(accounts, data)).toEqual({ status: 'accepted' });
    expect(sent).toEqual(['1797336000000']);
    const refusing = [
      venue('testnet', () => Promise.reject(new VenueRefusedError('rejected', 'Insufficient balance'))),
    ];
    expect(await submitVenueAction(refusing, data)).toEqual({ status: 'refused', message: 'Insufficient balance' });
  });

  it('lets an outage fail the job: the outcome is unknown', async () => {
    const down = [venue('mainnet', () => Promise.reject(new ProviderError('hyperliquid-exchange', 'transient', 'x')))];
    await expect(submitVenueAction(down, { venue: HYPERLIQUID, network: 'mainnet', ...signed })).rejects.toBeInstanceOf(
      ProviderError,
    );
    await expect(submitVenueAction(down, { venue: HYPERLIQUID, network: 'testnet', ...signed })).rejects.toThrow(
      /no account adapter/,
    );
  });

  it('refuses a malformed signature before anything is posted', async () => {
    const accounts = [venue('mainnet', () => Promise.reject(new Error('must not be called')))];
    const bad = { venue: HYPERLIQUID, network: 'mainnet', ...signed, signature: { r: '0x1', s: '0x2', v: 27 } };
    await expect(submitVenueAction(accounts, bad)).rejects.toThrow();
  });

  it('reads the account in the shape of the job answer', async () => {
    const answer = await readVenueAccount([venue('mainnet', () => Promise.resolve())], {
      venue: HYPERLIQUID,
      network: 'mainnet',
      account: ACCOUNT,
    });
    expect(answer).toMatchObject({ equity: '120.5', withdrawable: '100', marginUsed: '20.5', spotQuote: '0' });
    expect(answer.positions[0]).toMatchObject({
      asset: 'venue:hyperliquid/perp:BTC',
      leverage: '3',
      liquidationPrice: null,
    });
    expect(answer.tradingKeys).toEqual([
      { name: 'defigents', address: `0x${'b'.repeat(40)}`, validUntil: 1_800_000_000_000 },
    ]);
  });

  it('serves a venue on Solana: its addresses, its signatures, and trading keys it does not tell', async () => {
    const sent: SignedAccountAction[] = [];
    const hyperliquid = venue('mainnet', () => Promise.reject(new Error('wrong venue')));
    const pacifica: VenueAccounts = {
      ...venue('mainnet', (action) => {
        sent.push(action);
        return Promise.resolve();
      }),
      venue: PACIFICA,
      overview: async (address) => ({ ...(await hyperliquid.overview(address)), tradingKeys: null }),
    };
    const at = { venue: PACIFICA, network: 'mainnet', account: 'SysvarC1ock11111111111111111111111111111111' };
    const answer = await readVenueAccount([hyperliquid, pacifica], at);
    expect(answer.tradingKeys).toBeNull();
    const action = { action: { type: 'withdraw', data: { amount: '5' } }, signature: '2'.repeat(87) };
    const post = { ...at, ...action, nonce: 1_798_200_000_000, expiresAfter: 1_798_200_030_000 };
    expect(await submitVenueAction([hyperliquid, pacifica], post)).toEqual({ status: 'accepted' });
    expect(sent).toEqual([
      { account: at.account, ...action, nonce: 1_798_200_000_000, expiresAfter: 1_798_200_030_000 },
    ]);
  });
});

describe('venue markets job', () => {
  const btc: Instrument = {
    venue: HYPERLIQUID,
    market: perpAssetId(HYPERLIQUID, 'BTC'),
    symbol: 'BTC',
    venueRef: '0',
    kind: 'perp',
    lot: decimal('0.00001'),
    price: { kind: 'significant', figures: 5, maxDecimals: 1 },
    minNotional: decimal('10'),
    maxLeverage: 40,
  };
  const quiet: Instrument = {
    ...btc,
    market: perpAssetId(HYPERLIQUID, 'QUIET'),
    symbol: 'QUIET',
    venueRef: '7',
    closeOnly: 'Too quiet',
  };

  it('joins the markets of the network asked with their marks; a market without one has none', async () => {
    const markets = [
      {
        venue: HYPERLIQUID,
        network: 'mainnet' as const,
        instruments: () => Promise.resolve([btc, quiet]),
        marks: () =>
          Promise.resolve([{ market: btc.market, price: decimal('100000'), kind: 'mark' as const, at: new Date(0) }]),
      },
      {
        venue: HYPERLIQUID,
        network: 'testnet' as const,
        instruments: () => Promise.reject(new Error('wrong network')),
        marks: () => Promise.reject(new Error('wrong network')),
      },
    ];
    const read = await readVenueMarkets(markets, { venue: HYPERLIQUID, network: 'mainnet' });
    expect(read.markets).toEqual([
      {
        asset: btc.market,
        symbol: 'BTC',
        venueRef: '0',
        kind: 'perp',
        lot: '0.00001',
        price: { kind: 'significant', figures: 5, maxDecimals: 1 },
        minNotional: '10',
        maxLeverage: 40,
        mark: '100000',
      },
      expect.objectContaining({ symbol: 'QUIET', venueRef: '7', closeOnly: 'Too quiet', mark: null }),
    ]);
    await expect(readVenueMarkets([], { venue: HYPERLIQUID, network: 'mainnet' })).rejects.toThrow(/no venue adapter/u);
  });

  it('answers what the API accepts for a market with more leverage than any other venue has', async () => {
    const market = perpAssetId(IMPERIAL, 'BTC');
    const btc: Instrument = {
      venue: IMPERIAL,
      market,
      symbol: 'BTC',
      venueRef: 'BTC',
      kind: 'perp',
      lot: decimal('0.00001'),
      price: { kind: 'tick', tick: decimal('0.1') },
      minNotional: decimal('15'),
      // As Imperial listed it on 2026-12-26: a limit of 200 here refused the whole list.
      maxLeverage: 232,
    };
    const imperial = {
      venue: IMPERIAL,
      network: 'mainnet' as const,
      instruments: () => Promise.resolve([btc]),
      marks: () => Promise.resolve([]),
    };
    const read = await readVenueMarkets([imperial], { venue: IMPERIAL, network: 'mainnet' });
    expect(readVenueMarketsResult.parse(read).markets).toMatchObject([{ symbol: 'BTC', maxLeverage: 232 }]);
  });
});

describe('read-venue-candles (3-10c)', () => {
  it("reads a market's candles from the adapter of its venue and network, as numbers of milliseconds", async () => {
    const asked: VenueCandleRequest[] = [];
    const source = {
      id: 'candles',
      venue: HYPERLIQUID,
      network: 'mainnet' as const,
      maxCandles: 5000,
      candles: (request: VenueCandleRequest) => {
        asked.push(request);
        return Promise.resolve([
          {
            start: new Date(900_000),
            open: decimal('1'),
            high: decimal('2'),
            low: decimal('0.5'),
            close: decimal('1.5'),
          },
        ]);
      },
    };
    const market = perpAssetId(HYPERLIQUID, 'BTC');
    const read = await readVenueCandles([source], {
      venue: HYPERLIQUID,
      network: 'mainnet',
      market,
      interval: '15m',
      from: 0,
      to: 1_800_000,
    });
    expect(read.candles).toEqual([{ start: 900_000, open: '1', high: '2', low: '0.5', close: '1.5' }]);
    expect(asked).toEqual([{ market, interval: '15m', from: new Date(0), to: new Date(1_800_000) }]);
    await expect(
      readVenueCandles([source], { venue: HYPERLIQUID, network: 'testnet', market, interval: '1h', from: 0, to: 1 }),
    ).rejects.toThrow(/no candles/u);
  });
});

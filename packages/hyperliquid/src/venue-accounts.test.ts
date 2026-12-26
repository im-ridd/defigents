import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type Clock,
  DEFAULT_GATE_POLICY,
  type FetchFn,
  HttpClient,
  ProviderGate,
  WeightBudget,
} from '@defigents/providers';
import {
  describeVenueAccountsContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidExchange } from './exchange.ts';
import { DEPOSITOR, DEPOSITS_SINCE, HLP_STRATEGY, UNSIGNED_WITHDRAWAL } from './test-addresses.ts';
import { HyperliquidVenueAccounts } from './venue-accounts.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE } from './weight.ts';

function exchangesOf(file: string): RecordedExchange[] {
  const fixture = parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', file), 'utf8')) as {
    exchanges: RecordedExchange[];
  };
  return fixture.exchanges;
}

/** The account side recorded for 3-5, and the same account's portfolio recorded for the traders' curves. */
const PORTFOLIO = exchangesOf('hyperliquid-account.json').filter(
  (e) => (e.request.body as { type?: string } | undefined)?.type === 'portfolio',
);
const fixture = { exchanges: [...exchangesOf('hyperliquid-venue.json'), ...PORTFOLIO] };

const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
const ACCEPTED = { ...UNSIGNED_WITHDRAWAL, nonce: UNSIGNED_WITHDRAWAL.nonce + 1 };
/** On the wire: no `expiresAfter` when the action has none. */
const posted = (signed: typeof UNSIGNED_WITHDRAWAL): object => ({
  action: signed.action,
  nonce: signed.nonce,
  signature: signed.signature,
});

/**
 * The HLP account exists on the mainnet only, so its overview is read there; the refusal was
 * recorded on the testnet, where the exchange of these tests posts.
 */
function accounts(fetch: FetchFn, clock: Clock): HyperliquidVenueAccounts {
  const gate = (service: string): ProviderGate =>
    new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  const api = new HyperliquidApi({
    info: new HttpClient(gate('hyperliquid'), { fetch }),
    stats: new HttpClient(gate('hyperliquid-stats'), { fetch }),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE, clock),
  });
  const exchange = new HyperliquidExchange({
    http: new HttpClient(gate('hyperliquid-exchange'), { fetch }),
    network: 'testnet',
  });
  return new HyperliquidVenueAccounts({ id: 'hyperliquid-accounts', network: 'testnet', api, exchange });
}

const recorded = replayFetch(fixture.exchanges);

describeVenueAccountsContract('HyperliquidVenueAccounts', {
  create: accounts,
  account: { address: HLP_STRATEGY, fetch: recorded },
  actions: {
    accepted: {
      signed: ACCEPTED,
      fetch: replayFetch([
        {
          request: { method: 'POST', url: EXCHANGE, body: posted(ACCEPTED) },
          response: { status: 200, body: { status: 'ok', response: { type: 'default' } } },
        },
      ]),
    },
    refused: { signed: UNSIGNED_WITHDRAWAL, fetch: recorded },
  },
  deposits: { address: DEPOSITOR, since: DEPOSITS_SINCE, fetch: replayFetch(exchangesOf('hyperliquid-deposits.json')) },
});

describe('HyperliquidVenueAccounts', () => {
  it('reads margin, withdrawable and spot USDC as recorded, and the approved API wallets', async () => {
    const overview = await accounts(recorded, new ManualClock()).overview(HLP_STRATEGY);
    expect(overview.equity).toBe('3243363.1650700001');
    expect(overview.withdrawable).toBe('2981577.185751');
    expect(overview.marginUsed).toBe('130892.989623');
    expect(overview.spotQuote).toBe('0');
    expect(overview.positions).toHaveLength(10);
    expect(overview.tradingKeys).toEqual([]);
  });

  it("reads the account's value over the month, the finest window where windows overlap", async () => {
    const points = await accounts(recorded, new ManualClock()).valueHistory(HLP_STRATEGY);
    const raw = PORTFOLIO[0]?.response.body as [string, { accountValueHistory: [number, string][] }][];
    const windows = new Map(raw.map(([name, entry]) => [name, entry.accountValueHistory]));
    const dayStart = windows.get('day')?.[0]?.[0] ?? 0;
    const weekStart = windows.get('week')?.[0]?.[0] ?? 0;
    expect(points[0]?.at.getTime()).toBe(windows.get('month')?.[0]?.[0]);
    expect(points.at(-1)?.value).toBe(windows.get('day')?.at(-1)?.[1]);
    expect(points.filter((p) => p.at.getTime() >= dayStart)).toHaveLength(windows.get('day')?.length ?? -1);
    const weekly = windows.get('week')?.filter(([time]) => time < dayStart).length ?? -1;
    expect(points.filter((p) => p.at.getTime() >= weekStart && p.at.getTime() < dayStart)).toHaveLength(weekly);
  });

  it('tells the deposits from the rest of the ledger, and leaves out what came before the moment asked', async () => {
    const fetch = replayFetch(exchangesOf('hyperliquid-deposits.json'));
    const credits = await accounts(fetch, new ManualClock()).deposits(DEPOSITOR, DEPOSITS_SINCE);
    expect(credits.slice(0, 3)).toEqual([
      { at: new Date(1_770_744_327_082), amount: '495.59' },
      { at: new Date(1_771_516_557_147), amount: '1000' },
      { at: new Date(1_771_517_462_934), amount: '989.5' },
    ]);
  });

  it('keeps the venue expiry of an API wallet and lowercases its address', async () => {
    const answer = (type: string, body: unknown): RecordedExchange => ({
      request: { method: 'POST', url: 'https://api.hyperliquid.xyz/info', body: { type, user: HLP_STRATEGY } },
      response: { status: 200, body },
    });
    const fetch = replayFetch([
      answer('clearinghouseState', {
        marginSummary: { accountValue: '12.5' },
        assetPositions: [],
      }),
      answer('spotClearinghouseState', { balances: [{ coin: 'USDC', total: '7.25', hold: '0' }] }),
      answer('extraAgents', [
        { name: 'defigents', address: `0x${'A'.repeat(40)}`, validUntil: 1_800_000_000_000 },
        { name: 'other', address: `0x${'b'.repeat(40)}` },
      ]),
    ]);
    const overview = await accounts(fetch, new ManualClock()).overview(HLP_STRATEGY);
    expect(overview).toMatchObject({ equity: '12.5', withdrawable: '0', marginUsed: '0', spotQuote: '7.25' });
    expect(overview.tradingKeys).toEqual([
      { name: 'defigents', address: `0x${'a'.repeat(40)}`, validUntil: new Date(1_800_000_000_000) },
      { name: 'other', address: `0x${'b'.repeat(40)}`, validUntil: null },
    ]);
  });
});

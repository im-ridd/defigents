import { IMPERIAL, IMPERIAL_DEPOSITS, perpAssetId, VenueRefusedError, type VenueCandles } from '@defigents/core';
import type { Clock, FetchFn } from '@defigents/providers';
import { constantFetch, describeVenueAccountsContract, ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { addressesOf } from './addresses.ts';
import { ImperialCalls, ImperialCandles, ImperialVenueAccounts } from './index.ts';
import { NO_ACCOUNT, TRADING_ACCOUNT } from './test-addresses.ts';
import { apiOf, chainOf, fixture, recordedAt, recordedFetch } from './testing.ts';

const accounts = (fetch: FetchFn, clock: Clock = new ManualClock(recordedAt.getTime())) =>
  new ImperialVenueAccounts({ id: 'imperial-accounts', api: apiOf(fetch, clock), chain: chainOf(fetch, clock) });
const depositsSince = new Date(Math.floor(new Date(fixture.depositsSince).getTime()));

describeVenueAccountsContract('ImperialVenueAccounts', {
  create: accounts,
  account: { address: TRADING_ACCOUNT, fetch: recordedFetch },
  keepsValues: false,
  deposits: { address: TRADING_ACCOUNT, since: depositsSince, fetch: recordedFetch },
});

describe('ImperialVenueAccounts', () => {
  it('reads an address that never deposited as empty, without asking Imperial', async () => {
    const overview = await accounts(recordedFetch).overview(NO_ACCOUNT);
    expect(overview).toMatchObject({ equity: '0', positions: [], tradingKeys: [] });
  });

  it('sends no account action: the wallet moves its account by itself', async () => {
    await expect(accounts(recordedFetch).submitAccountAction()).rejects.toBeInstanceOf(VenueRefusedError);
  });
});

describe('ImperialCalls', () => {
  const calls = (fetch: FetchFn = recordedFetch) =>
    new ImperialCalls(chainOf(fetch, new ManualClock(recordedAt.getTime())));
  const absent = constantFetch(200, { jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: [null] } });
  const written = async (made: ReturnType<ImperialCalls['call']>) => {
    const call = await made;
    if (call.family !== 'solana') throw new Error('a Solana call');
    return call.instructions.map((i) => ({
      program: i.program,
      data: Buffer.from(i.data, 'base64').toString('hex'),
      accounts: i.accounts.map((a) => a.address),
      signers: i.accounts.filter((a) => a.signer).map((a) => a.address),
    }));
  };
  const program = IMPERIAL_DEPOSITS.mainnet?.bridge;

  it('opens the account with the first deposit only', async () => {
    const deposit = { kind: 'deposit', amount: 5_000_000n } as const;
    const first = await written(calls(absent).call(TRADING_ACCOUNT, deposit));
    // The bump of the wallet's own account there: read from Imperial's transactions for six wallets.
    const bump = addressesOf(TRADING_ACCOUNT).userBump.toString(16);
    expect(first.map((i) => i.data)).toEqual([`02${bump}00000000000000`, '01', '03404b4c0000000000']);
    expect(first[0]?.program).toBe(program);
    const later = await written(calls().call(TRADING_ACCOUNT, deposit));
    expect(later).toEqual(first.slice(1));
    const { walletUsdc, profileUsdc } = addressesOf(TRADING_ACCOUNT);
    expect(later[1]?.accounts).toEqual([walletUsdc, profileUsdc, TRADING_ACCOUNT]);
    expect(later.flatMap((i) => i.signers)).toEqual([TRADING_ACCOUNT, TRADING_ACCOUNT]);
  });

  it('takes back to the wallet no more than what is free', async () => {
    const [withdrawal] = await written(calls().call(TRADING_ACCOUNT, { kind: 'withdraw', amount: 1n }));
    expect(withdrawal?.data).toBe('0d00000000000000000100000000000000');
    expect(withdrawal?.accounts[4]).toBe(addressesOf(TRADING_ACCOUNT).walletUsdc);
    const tooMuch = calls().call(TRADING_ACCOUNT, { kind: 'withdraw', amount: 10n ** 15n });
    await expect(tooMuch).rejects.toBeInstanceOf(VenueRefusedError);
  });

  it('names the trading key, takes it away, and wants a deposit first', async () => {
    const naming = (address: string | null) => ({ kind: 'trading-key', address }) as const;
    const [set] = await written(calls().call(TRADING_ACCOUNT, naming(NO_ACCOUNT)));
    expect(set?.data).toMatch(/^22[0-9a-f]{64}$/);
    expect(set?.accounts).toEqual([addressesOf(TRADING_ACCOUNT).user, TRADING_ACCOUNT]);
    const [cleared] = await written(calls().call(TRADING_ACCOUNT, naming(null)));
    expect(cleared?.data).toBe(`22${'00'.repeat(32)}`);
    await expect(calls(absent).call(TRADING_ACCOUNT, naming(null))).rejects.toThrow(/deposit first/);
  });
});

describe('ImperialCandles', () => {
  it('draws the same coin of the other exchange, and nothing for a market that is not its own', async () => {
    const asked: string[] = [];
    const source: VenueCandles = {
      id: 'source',
      venue: 'venue:other' as VenueCandles['venue'],
      network: 'mainnet',
      maxCandles: 100,
      candles: ({ market }) => {
        asked.push(market);
        return Promise.resolve([]);
      },
    };
    const candles = new ImperialCandles({ id: 'imperial-candles', source });
    const window = { interval: '1h', from: new Date(0), to: new Date(1) } as const;
    await candles.candles({ ...window, market: perpAssetId(IMPERIAL, 'BTC') });
    await candles.candles({ ...window, market: perpAssetId(source.venue, 'BTC') });
    expect(asked).toEqual(['venue:other/perp:BTC']);
    expect(candles.maxCandles).toBe(100);
  });
});

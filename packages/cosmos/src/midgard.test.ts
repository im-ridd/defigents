import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { THORCHAIN, THORCHAIN_LCDS, THORCHAIN_MIDGARD } from './chain.ts';
import { CosmosLcd } from './lcd.ts';
import { MidgardApi, midgardMovements, ThorchainHistory, type MidgardAction } from './midgard.ts';
import { NODE_OPERATOR } from './test-wallets.ts';

const ME = NODE_OPERATOR;
const OTHER = 'thor1zklhsgcse0jcdr55wplftqek0fv4yad3hv8q3v';
const BOND_MODULE = 'thor17gw75axcnr8747pkanye45pnrwk7p9c3cqncsv';
const ETH_ADDRESS = '0xc715823018f60aa26392085f6b1ccf95455dbccb';
const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

const rune = (amount: string) => [{ asset: 'THOR.RUNE', amount }];
const action = (over: Partial<MidgardAction>): MidgardAction => ({
  type: 'send',
  status: 'success',
  date: '1795265407097059978',
  height: '28767148',
  in: [],
  out: [],
  ...over,
});

describe('midgardMovements', () => {
  it('a send out carries its fee; a send in moves RUNE without one', () => {
    const out = midgardMovements(
      action({
        in: [{ address: ME, coins: rune('50000000'), txID: 'AA' }],
        out: [{ address: OTHER, coins: rune('50000000'), txID: 'AA' }],
        metadata: { send: { networkFees: rune('2000000') } },
      }),
      ME,
      undefined,
      'test',
    );
    expect(out).toMatchObject({ hash: 'AA', kind: 'send', fee: 2_000_000n, counterparty: OTHER, complete: true });
    expect(out.movements).toEqual([{ assetId: THORCHAIN.native, delta: -50_000_000n }]);
    expect(out.timestamp.toISOString()).toBe('2026-11-21T12:50:07.097Z');
    const received = midgardMovements(
      action({
        in: [{ address: OTHER, coins: rune('70000000'), txID: 'BB' }],
        out: [{ address: ME, coins: rune('70000000'), txID: 'BB' }],
        metadata: { send: { networkFees: rune('2000000') } },
      }),
      ME,
      undefined,
      'test',
    );
    expect(received).toMatchObject({ hash: 'BB', kind: 'receive', fee: null, counterparty: OTHER });
    expect(received.movements[0]?.delta).toBe(70_000_000n);
  });

  it('a swap of RUNE for a coin of another chain is a swap with its RUNE leg; into RUNE adds it', () => {
    const sold = midgardMovements(
      action({
        type: 'swap',
        in: [{ address: ME, coins: rune('100000000'), txID: 'CC' }],
        out: [{ address: ETH_ADDRESS, coins: [{ asset: 'ETH.ETH', amount: '1000' }], txID: 'DD' }],
      }),
      ME,
      { known: 2_000_000n },
      'test',
    );
    expect(sold).toMatchObject({ hash: 'CC', kind: 'swap', fee: 2_000_000n, counterparty: ETH_ADDRESS });
    expect(sold.movements[0]?.delta).toBe(-100_000_000n);
    const bought = midgardMovements(
      action({
        type: 'swap',
        in: [{ address: 'bc1qsomeone', coins: [{ asset: 'BTC.BTC', amount: '1000' }], txID: 'EE' }],
        out: [{ address: ME, coins: rune('300000000'), txID: 'FF' }],
      }),
      ME,
      undefined,
      'test',
    );
    expect(bought).toMatchObject({ hash: 'EE', kind: 'swap', fee: null, complete: true });
    expect(bought.movements[0]?.delta).toBe(300_000_000n);
  });

  it('bonding moves nothing (the bond is in the balance); a failed deposit only pays its fee', () => {
    const bond = midgardMovements(
      action({
        type: 'bond',
        in: [{ address: ME, coins: rune('500000000'), txID: 'GG' }],
        out: [{ address: BOND_MODULE, coins: rune('500000000'), txID: 'GG' }],
      }),
      ME,
      { known: 2_000_000n },
      'test',
    );
    expect(bond).toMatchObject({ kind: 'stake', movements: [], fee: 2_000_000n });
    const failed = midgardMovements(
      action({ type: 'failed', in: [{ address: ME, coins: rune('500000000'), txID: 'HH' }] }),
      ME,
      { known: 2_000_000n },
      'test',
    );
    expect(failed).toMatchObject({ kind: 'failed', status: 'failed', movements: [], fee: 2_000_000n });
  });

  it('a deposit whose node record is gone has no fee and is marked incomplete', () => {
    const old = midgardMovements(
      action({ type: 'bond', in: [{ address: ME, coins: rune('1'), txID: 'II' }] }),
      ME,
      { known: null },
      'test',
    );
    expect(old).toMatchObject({ fee: null, complete: false });
  });
});

const read = (name: string): unknown =>
  parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));

describe('ThorchainHistory (recorded on a public node operator)', () => {
  const recorded = read('midgard-history.json') as { state: string; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.state) as { checkedAt: number };
  const wallet = walletAddress('cosmos', ME);
  const history = (fetch: FetchFn, clock: Clock) => {
    const http = (id: string) => new HttpClient(new ProviderGate(id, DEFAULT_GATE_POLICY, { clock }), { fetch });
    return new ThorchainHistory({
      id: 'thorchain-history',
      midgard: new MidgardApi(http(THORCHAIN_MIDGARD.id), THORCHAIN_MIDGARD.url),
      lcd: new CosmosLcd(THORCHAIN, http('liquify'), THORCHAIN_LCDS[0]?.url ?? ''),
      clock,
      backfillPages: 1,
    });
  };

  it('reads the newest page with the fees of recent deposits, then goes on from the token', async () => {
    const step = await history(replayFetch(recorded.exchanges), new ManualClock(checkedAt)).syncStep({
      wallet,
      chain: THORCHAIN.chainId,
      known: none,
    });
    expect(step.state).toBe(recorded.state);
    expect(step.complete).toBe(false);
    const kinds = new Set(step.transactions.map((t) => t.kind));
    expect(kinds).toContain('swap');
    expect(kinds).toContain('stake');
    // The newest swap's fee comes from the node; bonds move nothing.
    const newest = step.transactions.find((t) => t.hash.startsWith('199407'));
    expect(newest).toMatchObject({ fee: 2_000_000n, complete: true });
    for (const t of step.transactions.filter((t) => t.kind === 'stake')) expect(t.movements).toEqual([]);
  });

  it('looks for new actions once an hour, from the newest block read', async () => {
    const urls: string[] = [];
    const empty: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(jsonResponse(200, { actions: [], meta: {} }));
    };
    const step = await history(empty, new ManualClock(checkedAt + 3_600_000)).syncStep({
      wallet,
      chain: THORCHAIN.chainId,
      known: none,
      state: recorded.state,
    });
    const { newest, next } = JSON.parse(recorded.state) as { newest: number; next: string };
    expect(new URL(urls[0] ?? '').searchParams.get('fromHeight')).toBe(String(newest));
    expect(new URL(urls[1] ?? '').searchParams.get('nextPageToken')).toBe(next);
    // An empty older page: the history is read down to the first action.
    expect(step.complete).toBe(true);
  });
});

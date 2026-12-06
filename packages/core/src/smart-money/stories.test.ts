import { describe, expect, it } from 'vitest';
import { assetId, chainId } from '../ids/caip.ts';
import { decimal } from '../decimal.ts';
import { HYPERLIQUID, perpAssetId } from './model.ts';
import {
  accountShare,
  buildStories,
  isNotable,
  perpStoryKind,
  summarizeStories,
  type PerpStory,
  type RecordedMove,
} from './stories.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const ETH = perpAssetId(HYPERLIQUID, 'ETH');
const BASE = chainId('eip155', '8453');
const USDC = assetId(BASE, 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const AERO = assetId(BASE, 'erc20', '0x940181a94a35a4569e4529a3cdfb74e38fd98631');
const WHALE = '0x0000000000000000000000000000000000000001';
const SMALL = '0x0000000000000000000000000000000000000002';

function at(hour: number): Date {
  return new Date(Date.UTC(2026, 11, 5, hour));
}

function perp(
  over: Partial<RecordedMove> & Pick<RecordedMove, 'kind' | 'side' | 'quantity' | 'positionAfter'>,
): RecordedMove {
  return {
    address: WHALE,
    source: HYPERLIQUID,
    ts: at(10),
    asset: BTC,
    price: decimal('100'),
    valueUsd: decimal(String(Number(over.quantity) * 100)),
    realizedPnl: decimal('0'),
    fee: decimal('0'),
    hash: '0xabc',
    ...over,
  };
}

function only<T>(items: readonly T[]): T {
  expect(items).toHaveLength(1);
  const [item] = items;
  if (item === undefined) throw new Error('no item');
  return item;
}

describe('perp stories', () => {
  it('names a story by where the position starts and ends', () => {
    expect(perpStoryKind(decimal('0'), decimal('-5'))).toBe('opened');
    expect(perpStoryKind(decimal('5'), decimal('0'))).toBe('closed');
    expect(perpStoryKind(decimal('5'), decimal('-2'))).toBe('flipped');
    expect(perpStoryKind(decimal('5'), decimal('8'))).toBe('added');
    expect(perpStoryKind(decimal('-5'), decimal('-2'))).toBe('reduced');
    expect(perpStoryKind(decimal('0'), decimal('0'))).toBe('round-trip');
  });

  it('tells the orders of a short opened over two hours as one story', () => {
    const story = only(
      buildStories([
        perp({ kind: 'open', side: 'short', quantity: decimal('3'), positionAfter: decimal('-3'), ts: at(10) }),
        perp({
          kind: 'increase',
          side: 'short',
          quantity: decimal('2'),
          positionAfter: decimal('-5'),
          ts: at(12),
          price: decimal('110'),
          valueUsd: decimal('220'),
        }),
      ]),
    ) as PerpStory;
    expect(story).toMatchObject({
      kind: 'opened',
      side: 'short',
      orders: 2,
      positionBefore: '0',
      positionAfter: '-5',
      valueUsd: '520',
      averagePrice: '104',
    });
    expect(story.start).toEqual(at(10));
    expect(story.end).toEqual(at(12));
  });

  it('starts a new story after four quiet hours, and works out the position before it', () => {
    const stories = buildStories([
      perp({ kind: 'open', side: 'long', quantity: decimal('10'), positionAfter: decimal('10'), ts: at(1) }),
      perp({
        kind: 'reduce',
        side: 'long',
        quantity: decimal('4'),
        positionAfter: decimal('6'),
        ts: at(9),
        realizedPnl: decimal('25'),
        fee: decimal('1.5'),
      }),
    ]);
    expect(stories.map((s) => s.type === 'perp' && s.kind)).toEqual(['reduced', 'opened']);
    expect(stories[0]).toMatchObject({ positionBefore: '10', change: '-0.4', realizedPnl: '25', fees: '1.5' });
  });

  it('keeps traders and markets apart, and tells a flip and a quick round trip', () => {
    const stories = buildStories([
      perp({ kind: 'flip', side: 'short', quantity: decimal('8'), positionAfter: decimal('-3'), ts: at(5) }),
      perp({ kind: 'open', side: 'long', quantity: decimal('1'), positionAfter: decimal('1'), asset: ETH, ts: at(5) }),
      perp({ kind: 'close', side: 'long', quantity: decimal('1'), positionAfter: decimal('0'), asset: ETH, ts: at(6) }),
      perp({
        kind: 'open',
        side: 'long',
        quantity: decimal('1'),
        positionAfter: decimal('1'),
        address: SMALL,
        ts: at(5),
      }),
    ]);
    const name = (address: string): string => (address === SMALL ? 'small' : 'whale');
    const kinds = stories.flatMap((s) => (s.type === 'perp' ? [name(s.address) + ' ' + s.kind] : []));
    expect(kinds.toSorted((a, b) => a.localeCompare(b))).toEqual(['small opened', 'whale flipped', 'whale round-trip']);
    const flip = stories.find((s) => s.type === 'perp' && s.kind === 'flipped');
    expect(flip).toMatchObject({ positionBefore: '5', positionAfter: '-3', side: 'short' });
  });
});

describe('EVM stories', () => {
  it('tells the legs of a swap as one story worth the larger side', () => {
    const swap = (asset: typeof USDC, quantity: string, value: string): RecordedMove => ({
      address: WHALE,
      source: BASE,
      ts: at(8),
      kind: 'swap',
      asset,
      side: null,
      quantity: decimal(quantity),
      price: null,
      valueUsd: decimal(value),
      positionAfter: null,
      realizedPnl: null,
      fee: null,
      hash: '0xswap',
    });
    const story = only(buildStories([swap(USDC, '-60000', '60000'), swap(AERO, '50000', '59800')]));
    expect(story).toMatchObject({ type: 'evm', kind: 'swapped', valueUsd: '60000' });
    expect(story.type === 'evm' && story.legs).toHaveLength(2);
  });
});

describe('what counts', () => {
  const opened = (quantity: string): PerpStory =>
    only(
      buildStories([
        perp({ kind: 'open', side: 'long', quantity: decimal(quantity), positionAfter: decimal(quantity) }),
      ]),
    ) as PerpStory;

  it('weighs an opening against the trader’s own account', () => {
    // 200 coins × 100 $ = 20,000 $: 2% of a 1 M$ account, 0.2% of a 10 M$ one.
    expect(accountShare(opened('200'), decimal('1000000'))).toBe('0.02');
    expect(isNotable(opened('200'), decimal('1000000'))).toBe(true);
    expect(isNotable(opened('200'), decimal('10000000'))).toBe(false);
    // Above 50,000 $ it counts for anyone.
    expect(isNotable(opened('600'), decimal('100000000'))).toBe(true);
    expect(isNotable(opened('200'), null)).toBe(false);
  });

  it('counts adding or reducing only above a quarter of the position', () => {
    const [reduced] = buildStories([
      perp({ kind: 'reduce', side: 'long', quantity: decimal('1'), positionAfter: decimal('9') }),
    ]);
    const [halved] = buildStories([
      perp({ kind: 'reduce', side: 'long', quantity: decimal('5'), positionAfter: decimal('5') }),
    ]);
    expect(reduced && isNotable(reduced, decimal('1000000'))).toBe(false);
    expect(halved && isNotable(halved, decimal('1000000000'))).toBe(true);
    // A tenth of a big position, but 100 $ on a 300 $ account: it counts.
    expect(reduced && isNotable(reduced, decimal('300'))).toBe(true);
  });

  it('never counts a transfer: it moves money, it is no bet', () => {
    const transfer = only(
      buildStories([
        {
          address: WHALE,
          source: BASE,
          ts: at(8),
          kind: 'send',
          asset: USDC,
          side: null,
          quantity: decimal('-900000'),
          price: null,
          valueUsd: decimal('900000'),
          positionAfter: null,
          realizedPnl: null,
          fee: null,
          hash: '0xsend',
        },
      ]),
    );
    expect(transfer).toMatchObject({ kind: 'sent' });
    expect(isNotable(transfer, decimal('1000000'))).toBe(false);
  });
});

describe('summary', () => {
  it('adds up where the traders moved their money, signed by direction', () => {
    const summary = summarizeStories(
      buildStories([
        // Whale: short BTC 5 at 100 → −500 $ of exposure.
        perp({ kind: 'open', side: 'short', quantity: decimal('5'), positionAfter: decimal('-5') }),
        // Small: long BTC 2 at 100 → +200 $.
        perp({ kind: 'open', side: 'long', quantity: decimal('2'), positionAfter: decimal('2'), address: SMALL }),
        // Whale closes an ETH short: buys back 4 at 100 → +400 $.
        perp({ kind: 'close', side: 'short', quantity: decimal('4'), positionAfter: decimal('0'), asset: ETH }),
      ]),
    );
    expect(summary).toMatchObject({ traders: 2, opened: 2, closed: 1 });
    expect(summary.flows).toEqual([
      { asset: ETH, netUsd: '400', buyers: 1, sellers: 0 },
      { asset: BTC, netUsd: '-300', buyers: 1, sellers: 1 },
    ]);
  });
});

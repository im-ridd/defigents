import type { ComparedSwap, OperatorSwapComparisonResponse, SwapWayView } from '@defigents/api-contract';
import { formatUsd } from './format.ts';
import { count, DAY, READY, whole, type Trial } from './trials.ts';

/**
 * The ways behind a deposit address, side by side (ADR 0056, section 9): what the user would pay and what
 * would stay with us. Quotes only. Every figure is for display.
 */

const PROVIDERS: Readonly<Record<string, string>> = {
  'near-intents': 'NEAR Intents',
  relay: 'Relay',
  chainflip: 'Chainflip',
  thorchain: 'THORChain',
  fixedfloat: 'FixedFloat',
  exolix: 'Exolix',
  kyberswap: 'KyberSwap',
  velora: 'Velora',
  jupiter: 'Jupiter',
  across: 'Across',
  mayan: 'Mayan',
  direct: 'Our own swap',
};

export const swapProvider = (id: string): string => PROVIDERS[id] ?? id;

/** Who receives the deposit, and where our fee comes from. */
export const WAY_NOTES: Readonly<Record<SwapWayView['kind'], string>> = {
  service: 'Its address, our fee in the quote',
  'service-no-fee': 'Its address, nothing for us',
  'our-wallet': 'Our wallet, our fee on top',
  direct: 'Our wallet, swapped by us',
};

/** The deposit reaches an address of ours. */
export const throughUs = ({ kind }: SwapWayView): boolean => kind === 'our-wallet' || kind === 'direct';

/** A percentage of a swap in dollars: "$4.60". */
export const shareOf = (percent: string, usd: number): string => formatUsd(String((Number(percent) * usd) / 100));

const wholeName = ({ symbol, network }: ComparedSwap['sell']): string => `${symbol} (${network})`;

/** "ETH (Arbitrum) → USDC (Arbitrum)": the network always matters here. */
export const swapName = ({ sell, buy }: ComparedSwap): string => `${wholeName(sell)} → ${wholeName(buy)}`;

/** The pairs collected, in their order. */
export const swapNames = (swaps: readonly ComparedSwap[]): string[] => [...new Set(swaps.map(swapName))];

export const swapSizes = (swaps: readonly ComparedSwap[]): number[] =>
  [...new Set(swaps.map((s) => s.usd))].toSorted((a, b) => a - b);

export interface BestWays {
  /** The cheapest service that leaves us a fee. */
  readonly outside: SwapWayView | undefined;
  /** The cheapest with the deposit on a wallet of ours. */
  readonly ours: SwapWayView | undefined;
}

/** The best of each family; the ways come with the cheapest first. */
export const bestWays = ({ ways }: ComparedSwap): BestWays => ({
  outside: ways.find((w) => w.kind === 'service'),
  ours: ways.find(throughUs),
});

/** How many swaps cost the user less, or the same, through our wallets. */
function oursWin(swaps: readonly ComparedSwap[]): number {
  return swaps.filter((swap) => {
    const { outside, ours } = bestWays(swap);
    return ours !== undefined && (outside === undefined || Number(ours.typicalCost) <= Number(outside.typicalCost));
  }).length;
}

/** The collection as a trial of the Lab; undefined before its first round. */
export function swapTrial(data: OperatorSwapComparisonResponse, now: number = Date.now()): Trial | undefined {
  const { first, last, endsAt, swaps } = data;
  if (first === null || last === null || endsAt === null) return undefined;
  const end = Date.parse(endsAt);
  const days = Math.round((end - Date.parse(first)) / DAY);
  const done = Math.min(days, Math.max(0, Math.floor((now - Date.parse(first)) / DAY)));
  const over = now >= end;
  return {
    key: 'swaps',
    href: '/agents/lab/swaps',
    group: 'swaps',
    name: 'Swap with a deposit address',
    guide: {
      what: 'Asks again and again what each way to do the same swap would cost the user, and what it would leave us.',
      how: 'Every hour for a week, then every six hours, it asks the swap services and the routes we could sign ourselves for the same swaps, with our fee of 0.40%, and compares what would arrive with the market price of that moment. It never makes an order.',
      example:
        'The user sends $1,000 of BTC and $995.40 of ETH arrives: it cost them $4.60. If the service leaves us half of our fee, we keep $2.00 of it.',
    },
    setup: over ? 'Quotes only, every six hours' : 'Quotes only, every hour',
    realFunds: false,
    verdict: over ? { label: 'Week collected', tone: 'good' } : { label: 'Collecting', tone: 'neutral' },
    result: null,
    goals: [{ label: 'days', done, of: days }],
    needsYou: over ? READY : null,
    answerAt: over ? null : end,
    next: null,
    question: 'Which way is the cheapest for the user, and is it worth having the deposits on our own wallets?',
    soFar: `Through our wallets the user pays the same or less in ${String(oursWin(swaps))} of ${count(swaps.length, 'case')} (every swap at every size).`,
    missing: over
      ? 'Nothing: the week is complete. The quotes go on, to see who gets better or worse.'
      : `${whole(days - done)} more days of quotes.`,
    decision:
      'You choose the providers to use, on the Swap page. Holding deposits on our wallets also needs a legal opinion first: they are other people’s funds.',
    finished: false,
  };
}

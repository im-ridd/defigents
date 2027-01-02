import type { OwnSwapCostView } from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount, formatUsdFine } from './format.ts';
import { swapProvider } from './swap-comparison.ts';

/** What the swaps we sign cost, as their operator reads it: each transaction, how long it took, what held it up. */

type Sent = OwnSwapCostView['transactions'][number];
type Hitch = OwnSwapCostView['hitches'][number];

const PURPOSES: Readonly<Record<Sent['purpose'], string>> = {
  fund: 'Tokens of the gas wallet sent',
  account: 'Token account opened',
  gas: 'Gas sent to the address',
  approve: 'Token approved',
  swap: 'Swap',
  deliver: 'Sent to the recipient',
  // Before they left on their own, the gas and the fee went together.
  fee: 'Our part to the gas wallet',
  repay: 'Gas paid back to the gas wallet',
  refund: 'Sent back',
  sweep: 'What was left, back to the gas wallet',
};

/** Where a swap stands, for the operator: whoever has to be written to is the service, not us. */
export const STAGES: Readonly<Record<OwnSwapCostView['stage'], string>> = {
  waiting: 'Waiting for the deposit',
  incomplete: 'Less than agreed arrived',
  received: 'Deposit seen',
  swapping: 'Swapping',
  refunding: 'On its way back',
  delivered: 'Delivered',
  refunded: 'Refunded',
  failed: 'Stopped',
  expired: 'Nothing arrived',
};

const REASONS: Readonly<Record<string, string>> = {
  'signer-away': 'The signer was locked, or did not answer',
  'worker-away': 'The network or the prices could not be read',
  'gas-wallet-busy': 'The gas wallet was sending something else',
  'too-much-gas': 'The address kept asking for gas',
  'no-gas': 'The gas wallet did not hold enough',
  'price-moved': 'No route gave the price agreed',
  'network-refused': 'The network refused the transaction',
  DEPOSITS_PAUSED: 'Swaps were paused',
  DEPOSITS_NOT_READY: 'The signer was not ready',
  PLATFORM_LIMIT: 'A limit of the signer was reached',
};

const SECOND = 1000;
const MINUTE = 60;
/** Longer than this, a step is worth a look. */
const SLOW_SECONDS = 60;

/** "8 s", "2 min 5 s", "1 h 20 min" */
export function lasted(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const [minutes, rest] = [Math.floor(whole / MINUTE), whole % MINUTE];
  if (minutes >= MINUTE) return `${String(Math.floor(minutes / MINUTE))} h ${String(minutes % MINUTE)} min`;
  if (minutes === 0) return `${String(rest)} s`;
  return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`;
}

const between = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / SECOND;

/** Dollars with their sign, however few: "+$0.0041", "−$0.31". */
export function signedCost(usd: string): string {
  const value = Number(usd);
  if (value === 0) return '$0.00';
  return `${value > 0 ? '+' : '−'}${formatUsdFine(String(Math.abs(value)))}`;
}

/** "30 USDC to ETH on Arbitrum" */
export function costTitle({ sell, buy, sellAmount }: Pick<OwnSwapCostView, 'sell' | 'buy' | 'sellAmount'>): string {
  const sent = sell === null ? 'A coin' : `${formatAmount(fromBaseUnits(sellAmount, sell.decimals))} ${sell.symbol}`;
  const pair = `${sent} to ${buy?.symbol ?? 'another coin'}`;
  return sell === null ? pair : `${pair} on ${sell.network}`;
}

/** "Velora": who gave the price it was swapped at, or tried at; null before. */
export function swappedThrough({ transactions }: Pick<OwnSwapCostView, 'transactions'>): string | null {
  const provider = transactions.findLast((t) => t.purpose === 'swap')?.provider ?? null;
  return provider === null ? null : swapProvider(provider);
}

/** When the user had their money, or had it back; null while they still wait. */
function settledAt({ transactions, stage }: OwnSwapCostView): string | null {
  const paying = stage === 'refunded' ? ['refund'] : ['swap', 'deliver'];
  if (stage !== 'delivered' && stage !== 'refunded') return null;
  return transactions.findLast((t) => t.status === 'confirmed' && paying.includes(t.purpose))?.endedAt ?? null;
}

/** "Delivered in 24 s" */
export function stageText(swap: OwnSwapCostView): string {
  const settled = settledAt(swap);
  if (settled === null || swap.seenAt === null) return STAGES[swap.stage];
  return `${STAGES[swap.stage]} in ${lasted(between(swap.seenAt, settled))}`;
}

export interface SentLine {
  readonly key: string;
  readonly hash: string;
  readonly label: string;
  /** How long before it was sent, and how long the network took. */
  readonly pace: string;
  readonly cost: string;
  /** Failed, lost or slow. */
  readonly wrong: boolean;
}

const OUTCOMES: Readonly<Record<Exclude<Sent['status'], 'pending'>, string>> = {
  confirmed: 'confirmed',
  failed: 'undone by the network',
  dropped: 'lost',
};

function costOf({ status, paidUsd }: Sent): string {
  if (paidUsd !== null) return formatUsdFine(paidUsd);
  if (status === 'dropped') return 'Nothing';
  return status === 'pending' ? 'On its way' : 'Being read';
}

function labelOf({ purpose, provider }: Sent, feeApart: boolean): string {
  const what = purpose === 'fee' && feeApart ? 'Our fee to your wallet' : PURPOSES[purpose];
  return provider === null ? what : `${what} with ${swapProvider(provider)}`;
}

/** Each transaction with its pace: the first is counted from when the deposit was seen. */
export function sentLines({
  transactions,
  seenAt,
  feeApart,
}: Pick<OwnSwapCostView, 'transactions' | 'seenAt' | 'feeApart'>): SentLine[] {
  return transactions.map((t, index) => {
    const since = index === 0 ? seenAt : (transactions[index - 1]?.endedAt ?? null);
    const waited = since === null ? 0 : between(since, t.sentAt);
    const took = t.endedAt === null ? null : between(t.sentAt, t.endedAt);
    const end = took === null || t.status === 'pending' ? 'on its way' : `${OUTCOMES[t.status]} in ${lasted(took)}`;
    return {
      key: `${String(index)} ${t.hash}`,
      hash: t.hash,
      label: labelOf(t, feeApart),
      pace: waited < 1 ? `Sent at once, ${end}` : `Sent after ${lasted(waited)}, ${end}`,
      cost: costOf(t),
      wrong: t.status === 'failed' || t.status === 'dropped' || waited > SLOW_SECONDS || (took ?? 0) > SLOW_SECONDS,
    };
  });
}

/** What held it up: "No route gave the price agreed (3 times in 45 s)". */
export function hitchText({ reason, times, firstAt, lastAt }: Hitch): string {
  const what = REASONS[reason] ?? 'Something else went wrong';
  return times === 1 ? `${what}, once` : `${what}, ${String(times)} times in ${lasted(between(firstAt, lastAt))}`;
}

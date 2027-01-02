import { compareDecimals, divideDecimals, multiplyDecimals, roundDecimal, subtractDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import { DEPOSIT_SWAP_COINS, type DepositSwapCoin } from './coins.ts';
import { DIRECT_SWAP } from './direct-swap.ts';
import { isSignedRoute } from './providers.ts';

/**
 * Every way behind the deposit address, with what the user pays next to what stays with us (ADR 0056,
 * section 9): the services, the same services paid from a wallet of ours, and a swap of our own.
 */

/**
 * The quotes are collected every hour for this long, from the first round (docs/piani/fase-swap.md); then they go
 * on without an end, once in these many hours, to see a provider getting better or worse.
 */
export const SWAP_COMPARISON_DAYS = 7;
export const SWAP_COMPARISON_HOURS_AFTER = 6;
/** The fee the week of quotes is collected with: 0.40%. The one we want now is `DEFAULT_SWAP_KEEP_BPS`. */
export const SWAP_FEE_BPS = 40;

const BPS = 10_000n;
const ZERO = decimal('0');
const ONE = decimal('1');
const HUNDRED = decimal('100');
const PERCENT_DECIMALS = 4;
const SHARE_DECIMALS = 12;

/**
 * What one transfer from an address of ours costs, in base units of the coin sent, at the network fees of
 * 2026-12-26. On Tron it is the energy, and the TRX a new address needs before it can send a token.
 */
const FORWARD_COST: ReadonlyMap<AssetId, bigint> = new Map([
  [DEPOSIT_SWAP_COINS.btc.asset, 150n],
  [DEPOSIT_SWAP_COINS.ltc.asset, 150n],
  [DEPOSIT_SWAP_COINS.eth.asset, 1_500_000_000_000n],
  [DEPOSIT_SWAP_COINS.ethArbitrum.asset, 4_000_000_000_000n],
  [DEPOSIT_SWAP_COINS.sol.asset, 5_000n],
  [DEPOSIT_SWAP_COINS.usdtTron.asset, 2_300_000n],
]);

export type SwapWayKind =
  /** The service makes the address and takes our fee inside its quote. */
  | 'service'
  /** The same, for a service whose quote has no fee of ours: we earn nothing. */
  | 'service-no-fee'
  /** The deposit reaches us; we keep the fee and pay the service with the rest. */
  | 'our-wallet'
  /** The deposit reaches us and we swap it ourselves. */
  | 'direct';

/** What a service quoted for one swap over the rounds collected. */
export interface SwapQuoteHistory {
  readonly provider: string;
  /** Our fee inside its quotes. */
  readonly appFeeBps: number;
  /** Base units of what is sold, in the last round. */
  readonly sellAmount: bigint;
  /** Base units delivered times their price, over base units sent times theirs: the median round, and the last one. */
  readonly typical: DecimalString;
  /** Null when it had no quote in the last round. */
  readonly latest: DecimalString | null;
}

/** One way to do a swap; percentages of what the user sends. */
export interface SwapWay {
  readonly provider: string;
  readonly kind: SwapWayKind;
  /** All that is lost against the market prices, our fee included: the median round. */
  readonly typicalCost: DecimalString;
  readonly latestCost: DecimalString | null;
  /** What stays with us. */
  readonly kept: DecimalString;
}

/** What THORChain leaves of a fee, in hundredths: its nodes set the 12% it keeps (ADR 0068). */
const THORCHAIN_LEAVES = 88;

/** What is left to us of a fee asked to a service: NEAR Intents keeps half, THORChain 12%, the others nothing. */
export function keptFeeBps(provider: string, feeBps: number): number {
  if (provider === 'near-intents') return Math.ceil(feeBps / 2);
  return provider === 'thorchain' ? Math.floor((feeBps * THORCHAIN_LEAVES) / 100) : feeBps;
}

/**
 * What stays with us of every swap, whatever the route: 1% until the operator chooses another figure, and
 * never more than 10%. Not collected yet (ADR 0056, section 7).
 */
export const DEFAULT_SWAP_KEEP_BPS = 100;
export const MAX_SWAP_KEEP_BPS = 1000;

/** The fee to ask a service for so that `keepBps` stay with us: more where it keeps a part. */
export function feeToAskBps(provider: string, keepBps: number): number {
  if (provider === 'near-intents') return keepBps * 2;
  return provider === 'thorchain' ? Math.ceil((keepBps * 100) / THORCHAIN_LEAVES) : keepBps;
}

const bpsToPercent = (bps: number): DecimalString => divideDecimals(decimal(String(bps)), HUNDRED, 2) ?? ZERO;

/** 10 to the power of `places`, negative ones too. */
function powerOfTen(places: number): DecimalString {
  return decimal(places >= 0 ? `1${'0'.repeat(places)}` : `0.${'0'.repeat(-places - 1)}1`);
}

function costOf(delivered: DecimalString): DecimalString {
  return roundDecimal(multiplyDecimals(subtractDecimals(ONE, delivered), HUNDRED), PERCENT_DECIMALS);
}

/** The share of a deposit that reaches the service once we took our fee and paid the transfer; undefined for none. */
function forwardedShare(sell: DepositSwapCoin, amount: bigint): DecimalString | undefined {
  const transfer = FORWARD_COST.get(sell.asset);
  if (transfer === undefined || amount <= 0n) return undefined;
  const left = amount - (amount * BigInt(SWAP_FEE_BPS)) / BPS - transfer;
  if (left <= 0n) return undefined;
  return divideDecimals(decimal(String(left)), decimal(String(amount)), SHARE_DECIMALS);
}

function waysOf(sell: DepositSwapCoin, buy: DepositSwapCoin, history: SwapQuoteHistory): SwapWay[] {
  const { provider, appFeeBps, sellAmount } = history;
  const scale = powerOfTen(sell.decimals - buy.decimals);
  const typical = multiplyDecimals(history.typical, scale);
  const latest = history.latest === null ? null : multiplyDecimals(history.latest, scale);
  const way = (kind: SwapWayKind, keptBps: number, share: DecimalString): SwapWay => ({
    provider,
    kind,
    typicalCost: costOf(multiplyDecimals(typical, share)),
    latestCost: latest === null ? null : costOf(multiplyDecimals(latest, share)),
    kept: bpsToPercent(keptBps),
  });
  if (provider === DIRECT_SWAP || isSignedRoute(provider)) return [way('direct', appFeeBps, ONE)];
  if (appFeeBps > 0) return [way('service', keptFeeBps(provider, appFeeBps), ONE)];
  const share = forwardedShare(sell, sellAmount);
  const ours = share === undefined ? [] : [way('our-wallet', SWAP_FEE_BPS, share)];
  return [way('service-no-fee', 0, ONE), ...ours];
}

/** `direct` is the best of the routes on one network: once each has its own quotes it would only repeat them. */
function withoutRepeats(histories: readonly SwapQuoteHistory[]): readonly SwapQuoteHistory[] {
  const single = histories.some(({ provider }) => isSignedRoute(provider));
  return single ? histories.filter(({ provider }) => provider !== DIRECT_SWAP) : histories;
}

/** Every way to do a swap, the cheapest for the user first; what we keep only settles a tie. */
export function compareSwapWays(
  sell: DepositSwapCoin,
  buy: DepositSwapCoin,
  histories: readonly SwapQuoteHistory[],
): SwapWay[] {
  return withoutRepeats(histories)
    .flatMap((history) => waysOf(sell, buy, history))
    .sort(
      (a, b) =>
        compareDecimals(a.typicalCost, b.typicalCost) ||
        compareDecimals(b.kept, a.kept) ||
        a.provider.localeCompare(b.provider),
    );
}

import type { ExplorePool, ProtocolTier, YieldSuggestion } from '@defigents/api-contract';
import { formatAmount, formatDate, formatPercent } from './format.ts';

/** How the page words a pool: its risk, its coins, what to do before depositing. */

const TIER_LABEL: Readonly<Record<ProtocolTier, string>> = {
  'blue-chip': 'Blue chip',
  established: 'Established',
  emerging: 'Emerging',
};

export const riskLabel = (pool: Pick<ExplorePool, 'tier' | 'trusted'>): string =>
  pool.trusted ? 'Trusted by you' : TIER_LABEL[pool.tier];

/** Every reason to be careful: about the rate, then about the protocol. */
export const cautionsOf = (pool: Pick<ExplorePool, 'rateNotes' | 'warnings'>): readonly string[] => [
  ...pool.rateNotes,
  ...pool.warnings,
];

/** "4.43% in BOLD, CRV" when part of the rate comes as reward tokens. */
export function rewardPart(pool: Pick<ExplorePool, 'apyReward' | 'rewardSymbols'>): string | null {
  if (pool.apyReward === null || Number(pool.apyReward) === 0) return null;
  const tokens = pool.rewardSymbols.length > 0 ? pool.rewardSymbols.join(', ') : 'reward tokens';
  return `${formatPercent(pool.apyReward)} in ${tokens}`;
}

/** The distinct tokens of a pool (some markets list the same token twice). */
export const depositTokens = (pool: Pick<ExplorePool, 'poolTokens'>): string[] => [...new Set(pool.poolTokens)];

/**
 * The tokens to deposit: both of a liquidity pool ("USDC + WETH"), else the one the pool takes.
 * `fallback` names the coin when the pool's token has no known symbol.
 */
export function tokensLabel(
  pool: Pick<ExplorePool, 'poolTokens' | 'tokenSymbol'>,
  fallback: string | null = null,
): string {
  const tokens = depositTokens(pool);
  if (tokens.length > 1) return tokens.join(' + ');
  return pool.tokenSymbol ?? fallback ?? '?';
}

/** What has to happen first, in full: nothing, a bridge, or a swap to the other stablecoin. */
export function stepFirst(
  idea: Pick<YieldSuggestion, 'distance' | 'heldChainNames' | 'symbol' | 'tokenSymbol'>,
): string | null {
  if (idea.distance === 'other-network') return `Bridge from ${idea.heldChainNames.join(', ')}`;
  if (idea.distance === 'similar-coin') return `Swap ${idea.symbol ?? '?'} to ${idea.tokenSymbol ?? '?'}`;
  return null;
}

/** The same step in two words, for the closed row. */
export function stepShort(idea: Pick<YieldSuggestion, 'distance'>): string | null {
  if (idea.distance === 'other-network') return 'needs a bridge';
  if (idea.distance === 'similar-coin') return 'needs a swap';
  return null;
}

/** What the idea is measured on: "0.5 ETH on Base", or all of the coin from afar. */
export function heldText(idea: Pick<YieldSuggestion, 'distance' | 'chainName' | 'heldAmount' | 'symbol'>): string {
  const where = idea.distance === 'same-network' ? ` on ${idea.chainName}` : '';
  return `${formatAmount(idea.heldAmount)} ${idea.symbol ?? ''}${where}`.trim();
}

const DAY_MS = 86_400_000;

/** When a campaign ends: "in 5 days", "within a day", or the date when far. */
export function endsLine(endsAt: string | null, now: number): string {
  if (endsAt === null) return 'No end date';
  const days = Math.ceil((Date.parse(endsAt) - now) / DAY_MS);
  if (days <= 1) return 'Ends within a day';
  return days <= 14 ? `Ends in ${String(days)} days` : `Until ${formatDate(endsAt)}`;
}

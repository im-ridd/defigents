import {
  exploreKind,
  type EarnMechanism,
  type ExploreKind,
  type ExplorePool,
  type ExploreRisk,
  type IncentiveCampaign,
  type ProtocolTier,
} from '@defigents/api-contract';
import {
  coinOfSymbol,
  compareDecimals,
  decimal,
  inFamilyOf,
  pricedAsDollar,
  roundDecimal,
  sameCoinPrice,
  type DecimalString,
} from '@defigents/core';
import { warningsOf } from './protocol-warnings.ts';
import {
  acceptable,
  bySteadyRate,
  httpsOnly,
  IMPERMANENT_LOSS,
  MIN_SUGGESTED_TVL_USD,
  poolFacts,
  protocolResolver,
  tierOf,
  type CampaignOffer,
  type Protocol,
  type ProtocolContext,
  type YieldOffer,
} from './yield-offers.ts';

/**
 * The Explore tab of Earn (block 3e-4, ADR 0020): the best pools for a kind of coin, whether the
 * wallets hold it or not, with the same filters, risk tiers and workspace choices as the ideas for
 * the coins held. Pure.
 */
export interface ExploreInput extends ProtocolContext {
  readonly offers: readonly YieldOffer[];
  readonly chainNames: ReadonlyMap<string, string>;
  readonly kind: ExploreKind;
  /** Any token by symbol instead of the kind (block 3g). */
  readonly symbol?: string | undefined;
  readonly chainId?: string | undefined;
  /** Highest steady rate first (the default), or largest deposits first. */
  readonly sort?: 'apr' | 'tvl' | undefined;
  /** Smallest pool shown; the ideas' 10 million when absent. */
  readonly minTvlUsd?: DecimalString | undefined;
  /** Also farms with impermanent loss (block 3g, Explore only). */
  readonly priceRisk?: boolean | undefined;
  readonly mechanism?: EarnMechanism | undefined;
  readonly risk: ExploreRisk;
  readonly limit: number;
}

export interface ExploreResult {
  readonly pools: ExplorePool[];
  readonly networks: { chainId: string; name: string }[];
}

/** Largest deposits first. */
const byDeposits = (a: { readonly tvlUsd: DecimalString }, b: { readonly tvlUsd: DecimalString }): number =>
  compareDecimals(b.tvlUsd, a.tvlUsd);

/** Pools per protocol: the list shows a range of protocols, not twenty vaults of the same one. */
const PER_PROTOCOL = 2;

const TIERS_ACCEPTED: Readonly<Record<ExploreRisk, readonly ProtocolTier[]>> = {
  'blue-chip': ['blue-chip'],
  established: ['blue-chip', 'established'],
  all: ['blue-chip', 'established', 'emerging'],
};

interface Candidate {
  readonly offer: YieldOffer;
  readonly protocol: Protocol;
  readonly token: number;
}

/** The median of the prices of the tokens whose symbol matches, as the pools see them. */
function medianPrice(offers: readonly YieldOffer[], named: (symbol: string) => boolean): DecimalString | undefined {
  const prices = offers
    .flatMap((offer) =>
      offer.underlyingSymbols.flatMap((symbol, i) => {
        const price = offer.underlyingPrices[i] ?? null;
        return symbol !== null && named(symbol) && price !== null ? [price] : [];
      }),
    )
    .toSorted(compareDecimals);
  return prices[Math.floor(prices.length / 2)];
}

/**
 * The coin's price as the pools see it: the median price of the tokens named like it. No holding
 * is needed, and it is read with the pools, so the two never drift apart.
 */
export function referencePrice(offers: readonly YieldOffer[], key: string): DecimalString | undefined {
  return medianPrice(offers, (symbol) => coinOfSymbol(symbol)?.key === key);
}

/**
 * Whether a token is what the tab asks for, by its symbol and price; `stablePool` says the pool is
 * one of stablecoins (DefiLlama's flag; campaigns have none and pass true).
 */
type Target = (symbol: string, price: DecimalString, stablePool: boolean) => boolean;

/**
 * What the tab looks for: dollar stablecoins; a coin with its official tokens and its family
 * (LBTC for BTC, wstETH for ETH; block 3g); or any token by symbol, near the price most pools give
 * it (a lookalike with the same symbol is priced apart).
 */
function targetOf(input: ExploreInput): Target | undefined {
  // A search for a coin of the tab's kinds (BTC, WBTC, ETH…) is that kind, family included.
  const listed = input.symbol === undefined ? undefined : coinOfSymbol(input.symbol)?.key;
  const asKind = exploreKind.safeParse(listed);
  if (input.symbol !== undefined && !asKind.success) {
    const wanted = input.symbol.toUpperCase();
    const reference = medianPrice(input.offers, (symbol) => symbol === wanted);
    return reference === undefined
      ? undefined
      : (symbol, price) => symbol === wanted && sameCoinPrice(price, reference);
  }
  const kind = asKind.success ? asKind.data : input.kind;
  if (kind === 'stablecoins') return (_symbol, price, stablePool) => stablePool && pricedAsDollar(price);
  const reference = referencePrice(input.offers, kind);
  if (reference === undefined) return undefined;
  return (symbol, price) =>
    (coinOfSymbol(symbol)?.key === kind && sameCoinPrice(price, reference)) ||
    inFamilyOf(kind, symbol, price, reference);
}

/** The token of the pool the tab looks for, or -1. */
function tokenOf(offer: YieldOffer, target: Target): number {
  return offer.underlying.findIndex((_, i) => {
    const price = offer.underlyingPrices[i] ?? null;
    const symbol = offer.underlyingSymbols[i] ?? null;
    return price !== null && symbol !== null && target(symbol, price, offer.stablecoin);
  });
}

function candidates(input: ExploreInput): Candidate[] {
  const target = targetOf(input);
  if (target === undefined) return [];
  const resolve = protocolResolver(input);
  const filter = { minTvlUsd: input.minTvlUsd, priceRisk: input.priceRisk };
  return input.offers.flatMap((offer) => {
    const protocol = resolve(offer.project);
    if (!protocol || !acceptable(offer, protocol, filter)) return [];
    const token = tokenOf(offer, target);
    return token < 0 ? [] : [{ offer, protocol, token }];
  });
}

/** The filters of the tab: network, mechanism and the risk accepted. */
function wanted(input: ExploreInput, { offer, protocol }: Candidate): boolean {
  if (input.chainId !== undefined && offer.chainId !== input.chainId) return false;
  if (input.mechanism !== undefined && protocol.mechanism !== input.mechanism) return false;
  return TIERS_ACCEPTED[input.risk].includes(tierOf(offer, protocol));
}

/** The best pools of the kind, highest steady rate first, at most two per protocol. */
export function explorePools(input: ExploreInput): ExploreResult {
  const all = candidates(input);
  const chainName = (chainId: string): string => input.chainNames.get(chainId) ?? chainId;
  const networks = [...new Set(all.map((c) => c.offer.chainId))]
    .map((chainId) => ({ chainId, name: chainName(chainId) }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'en'));
  const perProtocol = new Map<string, number>();
  const picked: Candidate[] = [];
  const order = input.sort === 'tvl' ? byDeposits : bySteadyRate;
  for (const candidate of all.filter((c) => wanted(input, c)).toSorted((a, b) => order(a.offer, b.offer))) {
    if (picked.length >= input.limit) break;
    const count = perProtocol.get(candidate.offer.project) ?? 0;
    if (count >= PER_PROTOCOL) continue;
    perProtocol.set(candidate.offer.project, count + 1);
    picked.push(candidate);
  }
  return {
    pools: picked.map(({ offer, protocol, token }) => poolFacts(offer, protocol, token, chainName(offer.chainId))),
    networks,
  };
}

/** Campaigns shown: the best reward rates, at most this many and two per protocol. */
const CAMPAIGNS_SHOWN = 12;

/**
 * DefiLlama's slug of a campaign's protocol: Merkl says `morpho` or `Stake DAO`, DefiLlama
 * `morpho-blue` or `stake-dao`; the largest protocol of that name wins.
 */
export function protocolSlug(id: string | null, protocols: ProtocolContext['protocols']): string | undefined {
  if (id === null) return undefined;
  const wanted = id.toLowerCase().trim().replaceAll(/\s+/g, '-');
  if (protocols.has(wanted)) return wanted;
  let best: { slug: string; tvl: number } | undefined;
  for (const [slug, info] of protocols) {
    // Display only: the TVL chooses among names, it is not a value shown.
    const tvl = Number(info.tvlUsd ?? '0');
    if (slug.startsWith(`${wanted}-`) && (best === undefined || tvl > best.tvl)) best = { slug, tvl };
  }
  return best?.slug;
}

/** The token of the campaign the tab looks for, or undefined. */
function campaignToken(campaign: CampaignOffer, target: Target): string | undefined {
  return campaign.depositSymbols.find((symbol, i) => {
    const price = campaign.depositPrices[i] ?? null;
    return price !== null && target(symbol, price, true);
  });
}

const UNASSESSED = 'Not assessed: DefiLlama has no data on this protocol to judge its size, age and audits';

/** A trusted protocol's warnings are known and accepted. */
const protocolWarnings = (protocol: Protocol): string[] => warningsOf(protocol.trusted ? [] : protocol.notes, null);

/** The campaign as the page shows it, or undefined when its protocol is hidden or left out. */
function campaignView(
  campaign: CampaignOffer,
  token: string,
  input: ExploreInput,
  resolve: (slug: string) => Protocol | undefined,
): IncentiveCampaign | undefined {
  const slug = protocolSlug(campaign.protocol, input.protocols);
  const protocol = slug === undefined ? undefined : resolve(slug);
  // A protocol DefiLlama knows but the workspace hid, or the rules leave out: not shown.
  if (slug !== undefined && protocol === undefined) return undefined;
  const ofProtocol = protocol ? protocolWarnings(protocol) : [UNASSESSED];
  const warnings = campaign.action === 'pool' ? [IMPERMANENT_LOSS, ...ofProtocol] : ofProtocol;
  return {
    id: campaign.id,
    chainId: campaign.chainId,
    chainName: input.chainNames.get(campaign.chainId) ?? campaign.chainId,
    name: campaign.name,
    action: campaign.action,
    protocolName: protocol?.name ?? campaign.protocolName ?? campaign.protocol ?? 'Unknown protocol',
    tier: protocol?.tier ?? 'emerging',
    trusted: protocol?.trusted ?? false,
    warnings,
    tokenSymbol: token,
    logoUrl: null,
    apr: roundDecimal(campaign.apr, 2),
    nativeApr: campaign.nativeApr === null ? null : roundDecimal(campaign.nativeApr, 2),
    rewardSymbols: [...campaign.rewardSymbols],
    tvlUsd: roundDecimal(campaign.tvlUsd, 0),
    endsAt: campaign.endsAt?.toISOString() ?? null,
    url: httpsOnly(campaign.url),
  };
}

/** Whether the campaign passes the tab's filters: network, pool size, risk accepted, price risk. */
function campaignWanted(input: ExploreInput, campaign: CampaignOffer, view: IncentiveCampaign): boolean {
  // A campaign with no protocol named, or a reward too small to matter or too large to last, is noise.
  if (campaign.protocol === null || !saneReward(campaign.apr)) return false;
  if (input.chainId !== undefined && campaign.chainId !== input.chainId) return false;
  if (compareDecimals(campaign.tvlUsd, input.minTvlUsd ?? MIN_SUGGESTED_TVL_USD) < 0) return false;
  if (campaign.action === 'pool' && input.priceRisk !== true) return false;
  if (input.mechanism !== undefined && input.mechanism !== MECHANISM_OF_ACTION[campaign.action]) return false;
  return TIERS_ACCEPTED[input.risk].includes(view.tier);
}

/** Campaign rewards shown: from half a point (less is not worth a move) to 100% a year. */
const saneReward = (apr: DecimalString): boolean =>
  compareDecimals(apr, decimal('0.5')) >= 0 && compareDecimals(apr, decimal('100')) <= 0;

const MECHANISM_OF_ACTION: Readonly<Record<CampaignOffer['action'], EarnMechanism>> = {
  lend: 'lending',
  pool: 'liquidity',
  hold: 'liquidity',
  stake: 'staking',
};

/**
 * Incentive campaigns for the coins the tab looks for (block 3h): highest reward rate first, at
 * most two per protocol, with the same filters and risk tiers as the pools.
 */
export function exploreCampaigns(input: ExploreInput, campaigns: readonly CampaignOffer[]): IncentiveCampaign[] {
  const target = targetOf(input);
  if (target === undefined) return [];
  const resolve = protocolResolver(input);
  const views = campaigns.toSorted(campaignOrder(input)).flatMap((campaign) => {
    const token = campaignToken(campaign, target);
    const view = token === undefined ? undefined : campaignView(campaign, token, input, resolve);
    return view && campaignWanted(input, campaign, view) ? [view] : [];
  });
  const perProtocol = new Map<string, number>();
  return views
    .filter((view) => {
      const count = perProtocol.get(view.protocolName) ?? 0;
      perProtocol.set(view.protocolName, count + 1);
      return count < PER_PROTOCOL;
    })
    .slice(0, CAMPAIGNS_SHOWN);
}

/** Largest deposits first, or the best reward rate first. */
function campaignOrder(input: ExploreInput): (a: CampaignOffer, b: CampaignOffer) => number {
  return input.sort === 'tvl' ? byDeposits : (a, b) => compareDecimals(b.apr, a.apr);
}

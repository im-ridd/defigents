import {
  compareDecimals,
  decimalFromNumber,
  type CampaignAction,
  type DecimalString,
  type IncentiveCampaign,
  type IncentiveProvider,
} from '@defigents/core';
import { evmChainByEvmId } from '@defigents/evm';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const MERKL_OPPORTUNITIES_URL = 'https://api.merkl.xyz/v4/opportunities';

/** Opportunities per page, and pages at most (about 700 live ones on 2026-12-03). */
const PER_PAGE = 100;
const MAX_PAGES = 15;

/** Merkl's actions we show; BORROW pays for borrowing, not for earning on a deposit. */
const ACTIONS: Readonly<Record<string, CampaignAction>> = {
  LEND: 'lend',
  POOL: 'pool',
  HOLD: 'hold',
  STAKE: 'stake',
};

const TokenSchema = z.object({
  symbol: z.string(),
  price: z.number().nullish(),
  type: z.string().nullish(),
});
const OpportunitySchema = z.object({
  id: z.string(),
  chainId: z.number().int(),
  name: z.string(),
  status: z.string(),
  action: z.string(),
  tvl: z.number().nonnegative(),
  apr: z.number(),
  nativeApr: z.number().nullish(),
  latestCampaignEnd: z.union([z.string(), z.number()]).nullish(),
  depositUrl: z.string().nullish(),
  tokens: z.array(TokenSchema),
  protocol: z.object({ id: z.string(), name: z.string(), url: z.string().nullish() }).nullish(),
  rewardsRecord: z.object({ breakdowns: z.array(z.object({ token: TokenSchema })) }).nullish(),
});
type Opportunity = z.infer<typeof OpportunitySchema>;

export interface MerklCampaignsOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

const percent = (value: number | null | undefined): DecimalString | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : decimalFromNumber(value);

/** Only rewards in tokens: a campaign paying points (or nothing known) belongs to the airdrops. */
function tokenRewards(raw: Opportunity): string[] | undefined {
  const rewards = raw.rewardsRecord?.breakdowns.map((b) => b.token) ?? [];
  if (rewards.length === 0 || rewards.some((t) => t.type !== 'TOKEN')) return undefined;
  return [...new Set(rewards.map((t) => t.symbol.toUpperCase()))];
}

/** Real-world-asset markets (Aave Horizon…) are reserved to verified investors (KYC), as in ADR 0020. */
const restricted = (raw: Opportunity): boolean =>
  /\bRWA\b/i.test(raw.name) || raw.tokens.some((t) => /RWA/i.test(t.symbol));

function toCampaign(raw: Opportunity, now: number): IncentiveCampaign | undefined {
  const chain = evmChainByEvmId(raw.chainId);
  const action = ACTIONS[raw.action];
  const rewards = tokenRewards(raw);
  const apr = percent(raw.apr);
  const end =
    raw.latestCampaignEnd === null || raw.latestCampaignEnd === undefined ? null : Number(raw.latestCampaignEnd) * 1000;
  if (!chain || !action || !rewards || apr === null || raw.status !== 'LIVE' || restricted(raw)) return undefined;
  if (end !== null && (!Number.isFinite(end) || end <= now)) return undefined;
  return {
    id: raw.id,
    chainId: chain.chainId,
    name: raw.name,
    action,
    protocol: raw.protocol?.id ?? null,
    protocolName: raw.protocol?.name ?? null,
    protocolUrl: raw.protocol?.url ?? null,
    depositSymbols: raw.tokens.map((t) => t.symbol.toUpperCase()),
    depositPrices: raw.tokens.map((t) => percent(t.price)),
    tvlUsd: decimalFromNumber(raw.tvl),
    apr,
    nativeApr: percent(raw.nativeApr),
    rewardSymbols: rewards,
    endsAt: end === null ? null : new Date(end),
    url: raw.depositUrl ?? null,
  };
}

/**
 * Live incentive campaigns of Merkl (free, no key; block 3h): rewards in tokens on our EVM networks,
 * for supplying, providing liquidity, holding or staking. Campaigns for borrowing, paying points,
 * or already over are left out; the others are read page by page, each checked on its own.
 */
export class MerklCampaigns implements IncentiveProvider {
  readonly id = 'merkl-campaigns';
  readonly #options: MerklCampaignsOptions;

  constructor(options: MerklCampaignsOptions) {
    this.#options = options;
  }

  async getCampaigns(minTvlUsd: DecimalString): Promise<readonly IncentiveCampaign[]> {
    const { http } = this.#options;
    const now = (this.#options.clock ?? systemClock).now();
    const campaigns: IncentiveCampaign[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = `${MERKL_OPPORTUNITIES_URL}?status=LIVE&items=${String(PER_PAGE)}&page=${String(page)}`;
      const parsed = z.array(z.unknown()).safeParse(await http.json({ url }));
      if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid opportunities');
      for (const item of parsed.data) {
        const raw = OpportunitySchema.safeParse(item);
        const campaign = raw.success ? toCampaign(raw.data, now) : undefined;
        if (campaign && compareDecimals(campaign.tvlUsd, minTvlUsd) >= 0) campaigns.push(campaign);
      }
      if (parsed.data.length < PER_PAGE) break;
    }
    return campaigns;
  }
}

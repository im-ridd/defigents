import type {
  ExploreMinTvl,
  ExploreOptions,
  ExploreResponse,
  MembershipRole,
  PortfolioResponse,
  PositionsResponse,
  ProtocolChoice,
  ProtocolPreferencesResponse,
  YieldSuggestionsResponse,
} from '@defigents/api-contract';
import { assessProtocol, decimal, type DecimalString, type ProtocolInfo } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import type { CampaignOffer, YieldOffer } from './yield-offers.ts';
import { exploreCampaigns, explorePools } from './yield-explore.ts';
import { suggestYields } from './yield-suggestions.ts';
import type { WalletScope } from './wallet-scope.ts';

export interface YieldSuggestionsDeps {
  /** Holdings of the workspace or wallet; refuses non-members and foreign wallets. */
  portfolio: (session: SessionContext, tenantId: string, scope: WalletScope) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, scope: WalletScope) => Promise<PositionsResponse>;
  offers: () => Promise<YieldOffer[]>;
  /** Incentive campaigns paid in tokens (block 3h). */
  campaigns: () => Promise<CampaignOffer[]>;
  /** Logos we know by asset and by upper-case symbol: the cards' backgrounds. */
  logos: (
    assetIds: readonly string[],
    symbols: readonly string[],
  ) => Promise<{ byAsset: Map<string, string>; bySymbol: Map<string, string> }>;
  /** Names of every network we read: suggestions may point to one where nothing is held. */
  chainNames: () => Promise<Map<string, string>>;
  /** Facts about the protocols (ADR 0020). */
  protocols: () => Promise<Map<string, ProtocolInfo>>;
  preferences: {
    list: (ctx: TenantContext) => Promise<Map<string, ProtocolChoice>>;
    set: (ctx: TenantContext, protocol: string, choice: ProtocolChoice) => Promise<void>;
    remove: (ctx: TenantContext, protocol: string) => Promise<void>;
  };
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  now?: () => Date;
}

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);

/** Smallest pool of each choice of the Explore tab, in USD. */
const MIN_TVL: Readonly<Record<ExploreMinTvl, DecimalString>> = {
  '1m': decimal('1000000'),
  '10m': decimal('10000000'),
  '100m': decimal('100000000'),
};

/** Where the coins held could earn (Fase 3, blocks 3d and 3e), and the workspace's choices on protocols. */
export class YieldSuggestionsService {
  readonly #deps: YieldSuggestionsDeps;
  readonly #now: () => Date;

  constructor(deps: YieldSuggestionsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    // Not a member: answer as if the workspace did not exist.
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change protocol choices');
    return { tenantId, userId: session.userId };
  }

  /** The logo of each card's token: its own when we know the asset, else one of the same symbol. */
  async #withLogos<T extends { readonly tokenSymbol: string | null; readonly logoUrl: string | null }>(
    items: readonly T[],
  ): Promise<T[]> {
    const assetOf = (item: T): string | undefined => ('assetId' in item ? String(item.assetId) : undefined);
    const assets = items.flatMap((i) => assetOf(i) ?? []);
    const symbols = items.flatMap((i) => i.tokenSymbol ?? []);
    if (items.length === 0) return [];
    const { byAsset, bySymbol } = await this.#deps.logos(assets, symbols);
    return items.map((item) => {
      const asset = assetOf(item);
      const logo = (asset ? byAsset.get(asset) : undefined) ?? bySymbol.get(item.tokenSymbol?.toUpperCase() ?? '');
      return logo === undefined ? item : { ...item, logoUrl: logo };
    });
  }

  /** Read-only, any member. */
  async list(session: SessionContext, tenantId: string, scope: WalletScope): Promise<YieldSuggestionsResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, scope);
    const ctx: TenantContext = { tenantId, userId: session.userId };
    // Every network we read: the same coin may earn more where it is not held yet (ADR 0020).
    const [{ positions }, offers, chainNames, protocols, preferences] = await Promise.all([
      this.#deps.positions(session, tenantId, scope),
      this.#deps.offers(),
      this.#deps.chainNames(),
      this.#deps.protocols(),
      this.#deps.preferences.list(ctx),
    ]);
    const found = suggestYields({
      holdings: portfolio.assets,
      coins: portfolio.coins,
      offers,
      positions,
      chainNames,
      protocols,
      preferences,
      now: this.#now(),
    });
    return { suggestions: await this.#withLogos(found) };
  }

  /** The best pools for a kind of coin, held or not (Explore tab). Read-only, any member. */
  async explore(session: SessionContext, tenantId: string, query: ExploreOptions): Promise<ExploreResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const [offers, campaigns, chainNames, protocols, preferences] = await Promise.all([
      this.#deps.offers(),
      this.#deps.campaigns(),
      this.#deps.chainNames(),
      this.#deps.protocols(),
      this.#deps.preferences.list(ctx),
    ]);
    const { kind } = query;
    const input = {
      offers,
      chainNames,
      protocols,
      preferences,
      now: this.#now(),
      kind,
      symbol: query.symbol,
      chainId: query.chainId,
      mechanism: query.mechanism,
      risk: query.risk,
      minTvlUsd: MIN_TVL[query.minTvl],
      sort: query.sort,
      priceRisk: query.priceRisk,
      limit: query.limit,
    };
    const { pools, networks } = explorePools(input);
    return {
      kind,
      networks,
      pools: await this.#withLogos(pools),
      campaigns: await this.#withLogos(exploreCampaigns(input, campaigns)),
    };
  }

  /** The protocols the workspace trusts or hides, by name. Any member. */
  async preferences(session: SessionContext, tenantId: string): Promise<ProtocolPreferencesResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const [choices, protocols] = await Promise.all([this.#deps.preferences.list(ctx), this.#deps.protocols()]);
    const now = this.#now();
    const preferences = [...choices].map(([protocol, choice]) => ({
      protocol,
      name: assessProtocol(protocol, protocols.get(protocol), now).name,
      choice,
    }));
    return { preferences: preferences.toSorted((a, b) => a.name.localeCompare(b.name, 'en')) };
  }

  /** Owners and admins. Not a sensitive action: it only changes what the ideas show. */
  async setPreference(
    session: SessionContext,
    tenantId: string,
    protocol: string,
    choice: ProtocolChoice,
  ): Promise<void> {
    await this.#deps.preferences.set(await this.#access(session, tenantId, true), protocol, choice);
  }

  async removePreference(session: SessionContext, tenantId: string, protocol: string): Promise<void> {
    await this.#deps.preferences.remove(await this.#access(session, tenantId, true), protocol);
  }
}

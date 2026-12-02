import type { PortfolioResponse, PositionsResponse, YieldSuggestionsResponse } from '@defigents/api-contract';
import type { SessionContext } from '../auth/session.ts';
import { suggestYields, type YieldOffer } from './yield-suggestions.ts';

export interface YieldSuggestionsDeps {
  /** Holdings of the workspace or wallet; refuses non-members and foreign wallets. */
  portfolio: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PositionsResponse>;
  offers: () => Promise<YieldOffer[]>;
  /** Names of every network we read: suggestions may point to one where nothing is held. */
  chainNames: () => Promise<Map<string, string>>;
}

/** Where the coins held could earn (Fase 3, blocks 3d and 3e). Read-only, any member. */
export class YieldSuggestionsService {
  readonly #deps: YieldSuggestionsDeps;

  constructor(deps: YieldSuggestionsDeps) {
    this.#deps = deps;
  }

  async list(session: SessionContext, tenantId: string, walletId?: string): Promise<YieldSuggestionsResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, walletId);
    // Every network we read: the same coin may earn more where it is not held yet (ADR 0020).
    const [{ positions }, offers, chainNames] = await Promise.all([
      this.#deps.positions(session, tenantId, walletId),
      this.#deps.offers(),
      this.#deps.chainNames(),
    ]);
    const suggestions = suggestYields({
      holdings: portfolio.assets,
      coins: portfolio.coins,
      offers,
      positions,
      chainNames,
    });
    return { suggestions };
  }
}

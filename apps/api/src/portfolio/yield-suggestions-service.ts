import type { PortfolioResponse, PositionsResponse, YieldSuggestionsResponse } from '@defigents/api-contract';
import type { SessionContext } from '../auth/session.ts';
import { suggestYields, type YieldOffer } from './yield-suggestions.ts';

export interface YieldSuggestionsDeps {
  /** Holdings of the workspace or wallet; refuses non-members and foreign wallets. */
  portfolio: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PositionsResponse>;
  offers: (chainIds: readonly string[]) => Promise<YieldOffer[]>;
}

/** Where the coins held could earn (Fase 3, block 3d). Read-only, any member. */
export class YieldSuggestionsService {
  readonly #deps: YieldSuggestionsDeps;

  constructor(deps: YieldSuggestionsDeps) {
    this.#deps = deps;
  }

  async list(session: SessionContext, tenantId: string, walletId?: string): Promise<YieldSuggestionsResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, walletId);
    const chainIds = portfolio.byChain.map((c) => c.chainId);
    const [{ positions }, offers] = await Promise.all([
      this.#deps.positions(session, tenantId, walletId),
      this.#deps.offers(chainIds),
    ]);
    const chainNames = new Map(portfolio.byChain.map((c) => [c.chainId, c.name]));
    return { suggestions: suggestYields({ holdings: portfolio.assets, offers, positions, chainNames }) };
  }
}

import type {
  AnalyticsQuery,
  CompositionResponse,
  PortfolioResponse,
  PositionsResponse,
} from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { composition } from './composition.ts';

export interface AnalyticsServiceDeps {
  portfolio: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PositionsResponse>;
  /** The workspace's wallets and their families (exchange accounts, entries by hand, on chain). */
  walletFamilies: (session: SessionContext, tenantId: string) => Promise<ReadonlyMap<string, string>>;
}

/**
 * Analytics of the coins (Fase 4b): built on the same readings as the home page and Earn, so
 * every figure agrees with them. Any member; the services below check the access.
 */
export class AnalyticsService {
  readonly #deps: AnalyticsServiceDeps;

  constructor(deps: AnalyticsServiceDeps) {
    this.#deps = deps;
  }

  async composition(session: SessionContext, tenantId: string, query: AnalyticsQuery): Promise<CompositionResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, query.walletId);
    const [positions, families] = await Promise.all([
      this.#deps.positions(session, tenantId, query.walletId),
      this.#deps.walletFamilies(session, tenantId),
    ]);
    return composition({
      totalUsd: decimal(portfolio.totalUsd),
      coins: portfolio.coins,
      wallets: portfolio.byWallet.map((w) => ({
        family: families.get(w.walletId) ?? 'eip155',
        valueUsd: decimal(w.valueUsd),
      })),
      earningUsd: decimal(positions.summary.valueUsd),
    });
  }
}

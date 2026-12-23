import type { ChainFailure, ChainId, PositionProvider, PositionReport, WalletAddress } from '@defigents/core';

/**
 * Positions per chain, from every provider that reads it (Fase 3, ADR 0046): on Solana one for the
 * stake accounts and one for each DeFi API. Chains of the same provider go in one request (Zerion
 * answers every chain at once).
 */
export function positionRouter(providers: readonly PositionProvider[]): {
  getPositions(wallet: WalletAddress, chains: readonly ChainId[]): Promise<PositionReport>;
} {
  return {
    async getPositions(wallet, chains) {
      const reports: { provider: PositionProvider; report: PositionReport }[] = [];
      for (const provider of providers) {
        const own = chains.filter((chain) => provider.supportsChain(chain));
        if (own.length > 0) reports.push({ provider, report: await provider.getPositions({ wallet, chains: own }) });
      }
      const read = new Set(reports.flatMap((r) => r.report.covered));
      const failed: ChainFailure[] = [];
      const unread: string[] = [];
      for (const { provider, report } of reports) {
        failed.push(...report.failed);
        for (const { chainId } of report.failed) {
          // Without the names of its protocols the stored positions of the whole chain must stay.
          if (provider.protocols === undefined) read.delete(chainId);
          else if (read.has(chainId)) unread.push(...provider.protocols);
        }
      }
      return {
        positions: reports.flatMap((r) => r.report.positions).filter((p) => read.has(p.chainId)),
        covered: [...read],
        failed,
        assets: reports.flatMap((r) => r.report.assets ?? []),
        unread: [...new Set(unread)],
      };
    },
  };
}

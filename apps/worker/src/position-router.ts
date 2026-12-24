import type { ChainFailure, ChainId, PositionProvider, PositionReport, WalletAddress } from '@defigents/core';

/**
 * Who reads a chain: every provider of single protocols, and the first of those that read the whole
 * chain. The others of the whole chain are the same data from another node (Cosmos Hub has two), and
 * the same position read twice cannot be stored.
 */
function readersOf(chain: ChainId, providers: readonly PositionProvider[]): PositionProvider[] {
  const own = providers.filter((p) => p.supportsChain(chain));
  const whole = own.find((p) => p.protocols === undefined);
  return own.filter((p) => p === whole || p.protocols !== undefined);
}

/**
 * Positions per chain, from its readers (Fase 3, ADR 0046): on Solana one for the stake accounts and
 * one for each DeFi API. Chains of the same provider go in one request (Zerion answers every chain at
 * once).
 */
export function positionRouter(providers: readonly PositionProvider[]): {
  getPositions(wallet: WalletAddress, chains: readonly ChainId[]): Promise<PositionReport>;
} {
  return {
    async getPositions(wallet, chains) {
      const readers = new Map(chains.map((chain) => [chain, readersOf(chain, providers)]));
      const reports: { provider: PositionProvider; report: PositionReport }[] = [];
      for (const provider of providers) {
        const own = chains.filter((chain) => readers.get(chain)?.includes(provider));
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

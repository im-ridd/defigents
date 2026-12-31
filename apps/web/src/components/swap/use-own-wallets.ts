import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useCallback, useMemo } from 'react';
import { api } from '@/lib/api.ts';
import { lastAddress, ownWallets, walletAt, type OwnWallet } from '@/lib/own-wallets.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

export interface OwnWallets {
  /** Those on the network of a coin, the likeliest first. */
  readonly forCoin: (coin: Pick<DepositSwapCoinView, 'asset' | 'chain'>) => readonly OwnWallet[];
  /** What the user calls the wallet of an address; undefined when it is not one of theirs. */
  readonly nameOf: (address: string) => string | undefined;
}

/** The wallets the app already knows, to pick as an address. Without them, or without a session, there are none. */
export function useOwnWallets(swaps: readonly DepositSwapView[]): OwnWallets {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const loadFollowed = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { includeHidden: 'false' }) : Promise.resolve(undefined)),
    [tenantId],
  );
  const loadManaged = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { group: 'agents' }) : Promise.resolve(undefined)),
    [tenantId],
  );
  const { data: list } = useApiData(loadWallets, cacheKey('wallets', tenantId));
  const { data: followed } = useApiData(loadFollowed, cacheKey('portfolio', tenantId, undefined, false));
  const { data: managed } = useApiData(loadManaged, cacheKey('portfolio-agents', tenantId));
  return useMemo(() => {
    const wallets = list?.wallets ?? [];
    const portfolios = [followed, managed].filter((read) => read !== undefined);
    return {
      forCoin: (coin) => ownWallets(wallets, coin, { lastUsed: lastAddress(swaps, coin.chain), portfolios }),
      nameOf: (address) => (address.trim() === '' ? undefined : walletAt(wallets, address)?.label),
    };
  }, [list, followed, managed, swaps]);
}

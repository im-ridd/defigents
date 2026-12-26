import type { AssetId } from '../ids/caip.ts';
import { XMR } from '../portfolio/manual.ts';

/** A coin the swaps with a deposit address know: which network it is on is part of the asset id. */
export interface DepositSwapCoin {
  readonly asset: AssetId;
  readonly symbol: string;
  readonly decimals: number;
}

const coin = (asset: string, symbol: string, decimals: number): DepositSwapCoin => ({
  asset: asset as AssetId,
  symbol,
  decimals,
});

/** The coins of the quote comparison (docs/piani/fase-swap.md). */
export const DEPOSIT_SWAP_COINS = {
  btc: coin('bip122:000000000019d6689c085ae165831e93/slip44:0', 'BTC', 8),
  eth: coin('eip155:1/slip44:60', 'ETH', 18),
  sol: coin('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501', 'SOL', 9),
  ltc: coin('bip122:12a765e31ffd4059bada1e25190f6e98/slip44:2', 'LTC', 8),
  usdtTron: coin('tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'USDT', 6),
  usdcArbitrum: coin('eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831', 'USDC', 6),
  xmr: coin(XMR, 'XMR', 12),
} as const satisfies Record<string, DepositSwapCoin>;

const BY_ASSET: ReadonlyMap<AssetId, DepositSwapCoin> = new Map(
  Object.values(DEPOSIT_SWAP_COINS).map((known) => [known.asset, known]),
);

export function depositSwapCoin(asset: AssetId): DepositSwapCoin | undefined {
  return BY_ASSET.get(asset);
}

import type { AssetId } from '../ids/caip.ts';
import { XMR } from '../portfolio/manual.ts';

/** A coin the swaps with a deposit address know: which network it is on is part of the asset id. */
export interface DepositSwapCoin {
  readonly asset: AssetId;
  readonly symbol: string;
  readonly decimals: number;
  /** The name of its network, to show. */
  readonly network: string;
}

const coin = (asset: string, symbol: string, decimals: number, network: string): DepositSwapCoin => ({
  asset: asset as AssetId,
  symbol,
  decimals,
  network,
});

/** The coins of the quote comparison (docs/piani/fase-swap.md). */
export const DEPOSIT_SWAP_COINS = {
  btc: coin('bip122:000000000019d6689c085ae165831e93/slip44:0', 'BTC', 8, 'Bitcoin'),
  eth: coin('eip155:1/slip44:60', 'ETH', 18, 'Ethereum'),
  sol: coin('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501', 'SOL', 9, 'Solana'),
  ltc: coin('bip122:12a765e31ffd4059bada1e25190f6e98/slip44:2', 'LTC', 8, 'Litecoin'),
  usdtTron: coin('tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'USDT', 6, 'Tron'),
  usdcArbitrum: coin('eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831', 'USDC', 6, 'Arbitrum'),
  xmr: coin(XMR, 'XMR', 12, 'Monero'),
  ethArbitrum: coin('eip155:42161/slip44:60', 'ETH', 18, 'Arbitrum'),
  usdcEthereum: coin('eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'USDC', 6, 'Ethereum'),
  usdcSolana: coin(
    'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    'USDC',
    6,
    'Solana',
  ),
} as const satisfies Record<string, DepositSwapCoin>;

/**
 * The coins the Swap page always has; the others come from the lists of the services (`coin-list.ts`). Monero stays
 * out: only Exolix has it, a choice of its own (ADR 0056, section 6).
 */
export const OFFERED_SWAP_COINS: readonly DepositSwapCoin[] = Object.values(DEPOSIT_SWAP_COINS).filter(
  ({ asset }) => asset !== DEPOSIT_SWAP_COINS.xmr.asset,
);

/** The services as people know them. */
const SERVICE_NAMES: Readonly<Record<string, string>> = {
  'near-intents': 'NEAR Intents',
  relay: 'Relay',
  chainflip: 'Chainflip',
  thorchain: 'THORChain',
  fixedfloat: 'FixedFloat',
  exolix: 'Exolix',
  kyberswap: 'KyberSwap',
  velora: 'Velora',
  jupiter: 'Jupiter',
  across: 'Across',
  mayan: 'Mayan',
};
export const swapServiceName = (id: string): string => SERVICE_NAMES[id] ?? id;

const BY_ASSET: ReadonlyMap<AssetId, DepositSwapCoin> = new Map(
  Object.values(DEPOSIT_SWAP_COINS).map((known) => [known.asset, known]),
);

export function depositSwapCoin(asset: AssetId): DepositSwapCoin | undefined {
  return BY_ASSET.get(asset);
}

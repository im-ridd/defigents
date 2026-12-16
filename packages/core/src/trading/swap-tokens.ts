import type { AssetId, ChainId } from '../ids/caip.ts';

/**
 * Where a managed wallet can swap (Agents 3-8) and what it is offered to buy there: the chain's own
 * coin first, then a few well-known tokens (symbol and decimals of each read on chain on 2026-12-16). A short list
 * on purpose: a token found by its symbol alone can be a fake. The wallet's own holdings on the chain
 * are offered too, by the web.
 */

export interface SwapToken {
  readonly asset: AssetId;
  readonly symbol: string;
  readonly decimals: number;
}

export interface SwapChain {
  readonly chain: ChainId;
  /** The chain's coin first. */
  readonly tokens: readonly SwapToken[];
}

export const SOLANA_SWAP_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as ChainId;

type Entry = readonly [symbol: string, address: string, decimals: number];

function evmChain(evmId: number, coin: readonly [symbol: string, slip44: number], tokens: readonly Entry[]): SwapChain {
  const chain = `eip155:${String(evmId)}` as ChainId;
  return {
    chain,
    tokens: [
      { asset: `${chain}/slip44:${String(coin[1])}` as AssetId, symbol: coin[0], decimals: 18 },
      ...tokens.map(([symbol, address, decimals]) => ({
        asset: `${chain}/erc20:${address}` as AssetId,
        symbol,
        decimals,
      })),
    ],
  };
}

const USDC = 'USDC';
const USDT = 'USDT';
const WETH = 'WETH';
const OP_WETH = '0x4200000000000000000000000000000000000006';

/** The EVM chains KyberSwap or Velora serve, and Solana (Jupiter). */
export const SWAP_CHAINS: readonly SwapChain[] = [
  evmChain(
    1,
    ['ETH', 60],
    [
      [USDC, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 6],
      [USDT, '0xdac17f958d2ee523a2206206994597c13d831ec7', 6],
      [WETH, '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 18],
      ['WBTC', '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', 8],
      ['DAI', '0x6b175474e89094c44da98b954eedeac495271d0f', 18],
    ],
  ),
  evmChain(
    42_161,
    ['ETH', 60],
    [
      [USDC, '0xaf88d065e77c8cc2239327c5edb3a432268e5831', 6],
      [USDT, '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', 6],
      [WETH, '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', 18],
      ['WBTC', '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f', 8],
      ['ARB', '0x912ce59144191c1204e64559fe8253a0e49e6548', 18],
    ],
  ),
  evmChain(
    8453,
    ['ETH', 60],
    [
      [USDC, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 6],
      [WETH, OP_WETH, 18],
      ['cbBTC', '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 8],
    ],
  ),
  evmChain(
    10,
    ['ETH', 60],
    [
      [USDC, '0x0b2c639c533813f4aa9d7837caf62653d097ff85', 6],
      [USDT, '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58', 6],
      [WETH, OP_WETH, 18],
      ['OP', '0x4200000000000000000000000000000000000042', 18],
    ],
  ),
  evmChain(
    137,
    ['POL', 966],
    [
      [USDC, '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', 6],
      [USDT, '0xc2132d05d31c914a87c6611c10748aeb04b58e8f', 6],
      [WETH, '0x7ceb23fd6bc0add59e62ac25578270cff1b9f619', 18],
      ['WBTC', '0x1bfd67037b42cf73acf2047067bd4f2c47d9bfd6', 8],
    ],
  ),
  evmChain(
    56,
    ['BNB', 714],
    [
      [USDT, '0x55d398326f99059ff775485246999027b3197955', 18],
      [USDC, '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', 18],
      ['WBNB', '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', 18],
      ['ETH', '0x2170ed0880ac9a755fd29b2688956bd959f933f8', 18],
    ],
  ),
  evmChain(
    43_114,
    ['AVAX', 9000],
    [
      [USDC, '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e', 6],
      [USDT, '0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7', 6],
      ['WAVAX', '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7', 18],
    ],
  ),
  evmChain(
    130,
    ['ETH', 60],
    [
      [USDC, '0x078d782b760474a361dda0af3839290b0ef57ad6', 6],
      [WETH, OP_WETH, 18],
    ],
  ),
  evmChain(
    59_144,
    ['ETH', 60],
    [
      [USDC, '0x176211869ca2b568f2a7d4ee941e073a821ee1ff', 6],
      [WETH, '0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f', 18],
    ],
  ),
  evmChain(
    146,
    ['S', 10_007],
    [
      [USDC, '0x29219dd400f2bf60e5a23d13be72b486d4038894', 6],
      ['wS', '0x039e2fb66102314ce7b64ce5ce3e5183bc94ad38', 18],
    ],
  ),
  evmChain(
    999,
    ['HYPE', 2457],
    [
      ['USDT0', '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', 6],
      ['WHYPE', '0x5555555555555555555555555555555555555555', 18],
    ],
  ),
  evmChain(80_094, ['BERA', 8008], [['WBERA', '0x6969696969696969696969696969696969696969', 18]]),
  {
    chain: SOLANA_SWAP_CHAIN,
    tokens: [
      { asset: `${SOLANA_SWAP_CHAIN}/slip44:501` as AssetId, symbol: 'SOL', decimals: 9 },
      {
        asset: `${SOLANA_SWAP_CHAIN}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` as AssetId,
        symbol: USDC,
        decimals: 6,
      },
      {
        asset: `${SOLANA_SWAP_CHAIN}/token:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` as AssetId,
        symbol: USDT,
        decimals: 6,
      },
      {
        asset: `${SOLANA_SWAP_CHAIN}/token:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` as AssetId,
        symbol: 'JUP',
        decimals: 6,
      },
    ],
  },
];

const BY_CHAIN = new Map(SWAP_CHAINS.map((c) => [c.chain, c]));

/** The chain's swap offer; undefined where no route serves it. */
export function swapChain(chain: string): SwapChain | undefined {
  return BY_CHAIN.get(chain as ChainId);
}

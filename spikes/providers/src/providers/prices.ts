import { z } from 'zod';
import type { EvmChain } from '../chains.ts';
import { errorText, fetchJson } from '../http.ts';
import { NATIVE, type TokenKey } from '../types.ts';
import { chunk } from '../util.ts';

const KEYS_PER_REQUEST = 40;

const LlamaSchema = z.object({
  coins: z.record(z.string(), z.object({ price: z.number(), symbol: z.string().nullish() })),
});

export interface PriceBook {
  prices: Map<string, number>;
  errors: string[];
}

export function evmPriceKey(chain: EvmChain, token: TokenKey): string {
  return token === NATIVE ? `coingecko:${chain.nativeCoingecko}` : `${chain.llama}:${token}`;
}

export function solanaPriceKey(token: TokenKey): string {
  return token === NATIVE ? 'coingecko:solana' : `solana:${token}`;
}

/** Current USD prices from DefiLlama (free, no key), looked up by `chain:contract` or `coingecko:id`. */
export async function llamaPrices(keys: Iterable<string>): Promise<PriceBook> {
  const book: PriceBook = { prices: new Map(), errors: [] };
  for (const group of chunk([...new Set(keys)], KEYS_PER_REQUEST)) {
    try {
      const response = LlamaSchema.parse(
        await fetchJson('defillama', `https://coins.llama.fi/prices/current/${group.join(',')}`),
      );
      for (const [key, coin] of Object.entries(response.coins)) book.prices.set(key.toLowerCase(), coin.price);
    } catch (error) {
      book.errors.push(errorText(error));
    }
  }
  return book;
}

export function priceOf(book: PriceBook, key: string): number | undefined {
  return book.prices.get(key.toLowerCase());
}

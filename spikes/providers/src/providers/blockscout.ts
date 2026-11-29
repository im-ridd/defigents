import { z } from 'zod';
import { normalizeEvmToken, type EvmChain } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, fetchJson, HttpError } from '../http.ts';
import { NATIVE, newRun, type ProviderRun } from '../types.ts';
import { toBigInt } from '../util.ts';

const AddressSchema = z.object({ coin_balance: z.string().nullish() });

const TokenBalancesSchema = z.array(
  z.object({
    value: z.string().nullish(),
    token: z.object({
      address_hash: z.string().nullish(),
      address: z.string().nullish(),
      decimals: z.string().nullish(),
      symbol: z.string().nullish(),
      type: z.string(),
    }),
  }),
);

export async function blockscout(address: string, chains: readonly EvmChain[]): Promise<ProviderRun> {
  const run = newRun('blockscout');
  const key = env('BLOCKSCOUT_API_KEY');
  if (!key) {
    run.notes.push('saltato: BLOCKSCOUT_API_KEY mancante');
    return run;
  }
  for (const chain of chains) await readChain(run, key, address, chain);
  return run;
}

async function readChain(run: ProviderRun, key: string, address: string, chain: EvmChain): Promise<void> {
  const base = `https://api.blockscout.com/${chain.chainId}/api/v2/addresses/${address}`;
  try {
    const info = AddressSchema.parse(await fetchJson('blockscout', `${base}?apikey=${key}`));
    const tokens = TokenBalancesSchema.parse(await fetchJson('blockscout', `${base}/token-balances?apikey=${key}`));
    run.chainsOk.add(chain.id);
    addNative(run, chain, info.coin_balance);
    for (const item of tokens) addToken(run, chain, item);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : undefined;
    const hint = status === 404 ? ' (indirizzo mai visto o chain non supportata)' : '';
    run.errors.push(`${chain.id}: ${errorText(error)}${hint}`);
  }
}

function addNative(run: ProviderRun, chain: EvmChain, balance: string | null | undefined): void {
  const raw = toBigInt(balance);
  if (raw === undefined || raw === 0n) return;
  run.holdings.push({
    chain: chain.id,
    token: NATIVE,
    raw,
    decimals: 18,
    symbol: undefined,
    usd: undefined,
    spam: undefined,
  });
}

function addToken(run: ProviderRun, chain: EvmChain, item: z.infer<typeof TokenBalancesSchema>[number]): void {
  if (item.token.type !== 'ERC-20') return;
  const tokenAddress = item.token.address_hash ?? item.token.address;
  const raw = toBigInt(item.value);
  if (!tokenAddress || raw === undefined || raw === 0n) return;
  const decimals = toBigInt(item.token.decimals);
  run.holdings.push({
    chain: chain.id,
    token: normalizeEvmToken(chain, tokenAddress),
    raw,
    decimals: decimals === undefined ? undefined : Number(decimals),
    symbol: item.token.symbol ?? undefined,
    usd: undefined,
    spam: undefined,
  });
}

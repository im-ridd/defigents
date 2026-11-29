import { z } from 'zod';
import { chainByAlchemy, normalizeEvmToken, type EvmChain } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, fetchJson, postJsonInit } from '../http.ts';
import { newRun, type ProviderRun } from '../types.ts';
import { chunk, toBigInt } from '../util.ts';

/** Portfolio API limit: max 5 networks per address in one request. */
const MAX_NETWORKS_PER_REQUEST = 5;
const MAX_PAGES = 5;

const TokenSchema = z.object({
  network: z.string(),
  tokenAddress: z.string().nullable(),
  tokenBalance: z.string().nullable(),
  tokenMetadata: z
    .object({ decimals: z.number().nullish(), symbol: z.string().nullish() })
    .nullish(),
  tokenPrices: z.array(z.object({ currency: z.string(), value: z.string() })).nullish(),
  error: z.string().nullish(),
});

const ResponseSchema = z.object({
  data: z.object({ tokens: z.array(TokenSchema), pageKey: z.string().nullish() }),
  error: z
    .object({
      message: z.string(),
      partialErrors: z.array(z.object({ network: z.string(), message: z.string() })).nullish(),
    })
    .nullish(),
});

type AlchemyToken = z.infer<typeof TokenSchema>;

export async function alchemyPortfolio(address: string, chains: readonly EvmChain[]): Promise<ProviderRun> {
  const run = newRun('alchemy-portfolio');
  const key = env('ALCHEMY_API_KEY');
  if (!key) {
    run.notes.push('saltato: ALCHEMY_API_KEY mancante');
    return run;
  }
  const url = `https://api.g.alchemy.com/data/v1/${key}/assets/tokens/by-address`;
  for (const group of chunk(chains, MAX_NETWORKS_PER_REQUEST)) {
    await fetchGroup(run, url, address, group);
  }
  return run;
}

/**
 * The docs list `pageKey` only in the response; sending it back in the body is an assumption
 * this spike verifies (the report says how many pages were read and whether they repeated).
 */
async function fetchGroup(run: ProviderRun, url: string, address: string, group: EvmChain[]): Promise<void> {
  const label = group.map((c) => c.id).join(',');
  const base = {
    addresses: [{ address, networks: group.map((c) => c.alchemy) }],
    withMetadata: true,
    withPrices: true,
    includeNativeTokens: true,
    includeErc20Tokens: true,
  };
  const seenKeys = new Set<string>();
  let pageKey: string | undefined;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = pageKey ? { ...base, pageKey } : base;
      const response = ResponseSchema.parse(await fetchJson('alchemy', url, postJsonInit(body)));
      if (page === 1) recordPartialErrors(run, group, response);
      for (const token of response.data.tokens) addToken(run, token);
      pageKey = response.data.pageKey ?? undefined;
      if (!pageKey) return;
      if (seenKeys.has(pageKey)) {
        run.notes.push(`${label}: pageKey ripetuto alla pagina ${page}, paginazione non funzionante`);
        return;
      }
      seenKeys.add(pageKey);
    }
    run.notes.push(`${label}: fermato dopo ${MAX_PAGES} pagine`);
  } catch (error) {
    run.errors.push(`${label}: ${errorText(error)}`);
  }
}

function recordPartialErrors(run: ProviderRun, group: EvmChain[], response: z.infer<typeof ResponseSchema>): void {
  const failed = new Set<string>();
  for (const partial of response.error?.partialErrors ?? []) {
    failed.add(partial.network);
    run.errors.push(`${partial.network}: ${partial.message}`);
  }
  for (const c of group) if (!failed.has(c.alchemy)) run.chainsOk.add(c.id);
}

function addToken(run: ProviderRun, token: AlchemyToken): void {
  const chain = chainByAlchemy(token.network);
  if (!chain) {
    run.notes.push(`rete non in registro: ${token.network}`);
    return;
  }
  if (token.error) {
    run.errors.push(`${chain.id} ${token.tokenAddress ?? 'native'}: ${token.error}`);
    return;
  }
  const raw = toBigInt(token.tokenBalance);
  if (raw === undefined || raw === 0n) return;
  run.holdings.push({
    chain: chain.id,
    token: normalizeEvmToken(chain, token.tokenAddress),
    raw,
    decimals: token.tokenMetadata?.decimals ?? undefined,
    symbol: token.tokenMetadata?.symbol ?? undefined,
    usd: undefined,
    spam: undefined,
  });
}

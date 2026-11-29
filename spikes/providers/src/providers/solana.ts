import { z } from 'zod';
import { env } from '../env.ts';
import { errorText, jsonRpc } from '../http.ts';
import { NATIVE, newRun, newTruth, type ChainTruth, type ProviderRun } from '../types.ts';
import { toBigInt } from '../util.ts';

const CHAIN = 'solana';
const SOL_DECIMALS = 9;
const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
const DAS_PAGE_SIZE = 1000;
const DAS_MAX_PAGES = 10;
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];

const DasSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      token_info: z
        .object({
          balance: z.union([z.number(), z.string()]).nullish(),
          decimals: z.number().nullish(),
          symbol: z.string().nullish(),
          price_info: z.object({ total_price: z.number().nullish() }).nullish(),
        })
        .nullish(),
    }),
  ),
  nativeBalance: z.object({ lamports: z.union([z.number(), z.string()]), total_price: z.number().nullish() }).nullish(),
});

const BalanceSchema = z.object({ value: z.number() });

const TokenAccountsSchema = z.object({
  value: z.array(
    z.object({
      account: z.object({
        data: z.object({
          parsed: z.object({
            info: z.object({ mint: z.string(), tokenAmount: z.object({ amount: z.string(), decimals: z.number() }) }),
          }),
        }),
      }),
    }),
  ),
});

function heliusUrl(): string | undefined {
  const key = env('HELIUS_API_KEY');
  return key ? `https://mainnet.helius-rpc.com/?api-key=${key}` : undefined;
}

export async function heliusDas(owner: string): Promise<ProviderRun> {
  const run = newRun('helius-das');
  const url = heliusUrl();
  if (!url) {
    run.notes.push('saltato: HELIUS_API_KEY mancante');
    return run;
  }
  try {
    await readDasPages(run, url, owner);
    run.chainsOk.add(CHAIN);
  } catch (error) {
    run.errors.push(`getAssetsByOwner: ${errorText(error)}`);
  }
  return run;
}

async function readDasPages(run: ProviderRun, url: string, owner: string): Promise<void> {
  for (let page = 1; page <= DAS_MAX_PAGES; page++) {
    const params = {
      ownerAddress: owner,
      page,
      limit: DAS_PAGE_SIZE,
      displayOptions: { showFungible: true, showNativeBalance: true },
    };
    const result = DasSchema.parse(await jsonRpc('helius', url, 'getAssetsByOwner', params));
    if (page === 1) addDasNative(run, result.nativeBalance);
    for (const item of result.items) addDasToken(run, item);
    if (result.items.length < DAS_PAGE_SIZE) return;
  }
  run.notes.push(`letti solo i primi ${DAS_MAX_PAGES * DAS_PAGE_SIZE} asset`);
}

function addDasNative(run: ProviderRun, native: z.infer<typeof DasSchema>['nativeBalance']): void {
  const raw = toBigInt(native?.lamports);
  if (raw === undefined || raw === 0n) return;
  run.holdings.push({
    chain: CHAIN,
    token: NATIVE,
    raw,
    decimals: SOL_DECIMALS,
    symbol: 'SOL',
    usd: native?.total_price ?? undefined,
    spam: undefined,
  });
}

function addDasToken(run: ProviderRun, item: z.infer<typeof DasSchema>['items'][number]): void {
  const info = item.token_info;
  const raw = toBigInt(info?.balance);
  if (!info || raw === undefined || raw === 0n) return;
  run.holdings.push({
    chain: CHAIN,
    token: item.id,
    raw,
    decimals: info.decimals ?? undefined,
    symbol: info.symbol ?? undefined,
    usd: info.price_info?.total_price ?? undefined,
    spam: undefined,
  });
}

/** Reads SOL + SPL balances (classic and Token-2022) directly via RPC: public node first, Helius as fallback. */
export async function readSolanaTruth(owner: string): Promise<ChainTruth> {
  const truth = newTruth(CHAIN, SOL_DECIMALS);
  const endpoints = [{ provider: 'solana-rpc', url: PUBLIC_RPC }];
  const helius = heliusUrl();
  if (helius) endpoints.push({ provider: 'helius', url: helius });
  for (const endpoint of endpoints) {
    try {
      truth.tokens.clear();
      const balance = BalanceSchema.parse(await jsonRpc(endpoint.provider, endpoint.url, 'getBalance', [owner]));
      truth.native = BigInt(balance.value);
      for (const programId of TOKEN_PROGRAMS) await readTokenAccounts(truth, endpoint, owner, programId);
      truth.rpc = endpoint.provider;
      return truth;
    } catch (error) {
      truth.errors.push(`${endpoint.provider}: ${errorText(error)}`);
    }
  }
  return truth;
}

async function readTokenAccounts(
  truth: ChainTruth,
  endpoint: { provider: string; url: string },
  owner: string,
  programId: string,
): Promise<void> {
  const result = TokenAccountsSchema.parse(
    await jsonRpc(endpoint.provider, endpoint.url, 'getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }]),
  );
  for (const entry of result.value) {
    const info = entry.account.data.parsed.info;
    const previous = truth.tokens.get(info.mint)?.raw ?? 0n;
    truth.tokens.set(info.mint, {
      raw: previous + BigInt(info.tokenAmount.amount),
      decimals: info.tokenAmount.decimals,
      symbol: undefined,
    });
  }
}

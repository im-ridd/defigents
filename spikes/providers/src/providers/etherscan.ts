import { z } from 'zod';
import { normalizeEvmToken, type EvmChain } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, fetchJson, sleep } from '../http.ts';
import { NATIVE, newRun, type ProviderRun } from '../types.ts';
import { toBigInt } from '../util.ts';

const PAGE_SIZE = 1000;
const RATE_LIMIT_ATTEMPTS = 3;

const EnvelopeSchema = z.object({ status: z.string(), message: z.string(), result: z.unknown() });

const TokenTxSchema = z.array(
  z.object({ contractAddress: z.string(), tokenSymbol: z.string().nullish(), tokenDecimal: z.string().nullish() }),
);

/**
 * Etherscan's free tier has no "token balances" endpoint: it gives the native balance
 * and discovers tokens from the transfer history. Token balances come from the on-chain truth.
 */
export async function etherscan(address: string, chains: readonly EvmChain[]): Promise<ProviderRun> {
  const run = newRun('etherscan');
  const key = env('ETHERSCAN_API_KEY');
  if (!key) {
    run.notes.push('saltato: ETHERSCAN_API_KEY mancante');
    return run;
  }
  for (const chain of chains) await readChain(run, key, address, chain);
  return run;
}

/** Etherscan reports rate limiting as HTTP 200 + status "0", so it is retried here, not in http.ts. */
export async function etherscanCall(key: string, params: Record<string, string>): Promise<unknown> {
  const query = new URLSearchParams({ ...params, apikey: key });
  const url = `https://api.etherscan.io/v2/api?${query.toString()}`;
  for (let attempt = 1; ; attempt++) {
    const envelope = EnvelopeSchema.parse(await fetchJson('etherscan', url));
    if (envelope.status === '1') return envelope.result;
    if (envelope.message.startsWith('No transactions found')) return [];
    const detail = typeof envelope.result === 'string' ? envelope.result : JSON.stringify(envelope.result);
    if (!detail.includes('Max calls per sec') || attempt >= RATE_LIMIT_ATTEMPTS) {
      throw new Error(`${envelope.message}: ${detail}`);
    }
    await sleep(1200 * attempt);
  }
}

async function readChain(run: ProviderRun, key: string, address: string, chain: EvmChain): Promise<void> {
  const chainid = String(chain.chainId);
  try {
    const balance = z.string().parse(await etherscanCall(key, { chainid, module: 'account', action: 'balance', address, tag: 'latest' }));
    const transfers = TokenTxSchema.parse(
      await etherscanCall(key, {
        chainid,
        module: 'account',
        action: 'tokentx',
        address,
        page: '1',
        offset: String(PAGE_SIZE),
        sort: 'desc',
      }),
    );
    run.chainsOk.add(chain.id);
    addNative(run, chain, balance);
    addDiscoveredTokens(run, chain, transfers);
    if (transfers.length >= PAGE_SIZE) run.notes.push(`${chain.id}: storico token troncato a ${PAGE_SIZE} trasferimenti`);
  } catch (error) {
    run.errors.push(`${chain.id}: ${errorText(error)}`);
  }
}

function addNative(run: ProviderRun, chain: EvmChain, balance: string): void {
  const raw = toBigInt(balance);
  if (raw === undefined || raw === 0n) return;
  run.holdings.push({ chain: chain.id, token: NATIVE, raw, decimals: 18, symbol: undefined, usd: undefined, spam: undefined });
}

function addDiscoveredTokens(run: ProviderRun, chain: EvmChain, transfers: z.infer<typeof TokenTxSchema>): void {
  const seen = new Set<string>();
  for (const transfer of transfers) {
    const token = normalizeEvmToken(chain, transfer.contractAddress);
    if (token === NATIVE || seen.has(token)) continue;
    seen.add(token);
    const decimals = toBigInt(transfer.tokenDecimal);
    run.holdings.push({
      chain: chain.id,
      token,
      raw: undefined,
      decimals: decimals === undefined ? undefined : Number(decimals),
      symbol: transfer.tokenSymbol ?? undefined,
      usd: undefined,
      spam: undefined,
    });
  }
}

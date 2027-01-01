/**
 * Records the fixtures of the token accounts of an address used once (plan S-3h), calling the public Solana RPC.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:accounts` (no key).
 * Only public, well-known addresses are used, never the user's wallets; nothing is signed or sent.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { parsePreciseJson, preciseJson, type RecordedExchange } from '@defigents/providers/testing';
import { ACCOUNT_CASES, runAccountCases } from '../src/account-cases.ts';
import { SOLANA_PUBLIC_RPC, SolanaTokenAccounts } from '../src/index.ts';

/** That wallet has thousands of accounts: the adapter is shown these many empty ones, and one that is not. */
const EMPTY_ACCOUNTS = 2;

interface ListedAccount {
  readonly account: {
    readonly data: { readonly parsed: { readonly info: { readonly tokenAmount: { amount: string } } } };
  };
}

function cut(body: unknown): unknown {
  const { result } = body as { result?: { value?: unknown } };
  if (!Array.isArray(result?.value)) return body;
  const listed = result.value as ListedAccount[];
  const isEmpty = (a: ListedAccount): boolean => a.account.data.parsed.info.tokenAmount.amount === '0';
  const value = [...listed.filter((a) => !isEmpty(a)).slice(0, 1), ...listed.filter(isEmpty).slice(0, EMPTY_ACCOUNTS)];
  return { ...(body as object), result: { ...result, value } };
}

const exchanges: RecordedExchange[] = [];
const fetchCut = async (url: string, init: RequestInit): Promise<Response> => {
  const response = await fetch(url, init);
  const body = cut(parsePreciseJson(await response.text()));
  const request = { method: 'POST', url, body: parsePreciseJson(typeof init.body === 'string' ? init.body : '') };
  exchanges.push({ request, response: { status: response.status, body } });
  return new Response(preciseJson(body), { status: response.status });
};

const accounts = new SolanaTokenAccounts({
  id: 'solana-rpc',
  http: new HttpClient(new ProviderGate('solana-rpc', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1500 }), {
    fetch: fetchCut,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
    timeoutMs: 40_000,
  }),
  url: SOLANA_PUBLIC_RPC,
});
console.warn(ACCOUNT_CASES, await runAccountCases(accounts));
writeFileSync(resolve(import.meta.dirname, '../fixtures/solana-accounts.json'), `${preciseJson(exchanges, 2)}\n`);
console.warn(`saved fixtures/solana-accounts.json: ${String(exchanges.length)} exchanges`);

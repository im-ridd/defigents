import type { FetchFn } from '@defigents/providers';
import { jsonResponse } from '@defigents/providers/testing';
import { base64 } from '@scure/base';
import { TOKEN_PROGRAMS } from './chain.ts';

/** A Solana node for the tests: it knows the tokens of one wallet and some accounts. */

export interface TestToken {
  readonly mint: string;
  readonly amount: string;
  readonly decimals: number;
}

export interface TestChain {
  /** In the first token program, one account each. */
  readonly tokens?: readonly TestToken[];
  /** In the second one (Token-2022). */
  readonly tokens2022?: readonly TestToken[];
  /** Accounts by address, with the program they belong to. */
  readonly accounts?: ReadonlyMap<string, { readonly owner: string; readonly data: Uint8Array }>;
}

interface Call {
  readonly method: string;
  readonly params: readonly [unknown, unknown];
}

export function testNode({ tokens = [], tokens2022 = [], accounts = new Map() }: TestChain): {
  fetch: FetchFn;
  calls: Call[];
} {
  const calls: Call[] = [];
  const holdings = (program: string): unknown[] =>
    (program === TOKEN_PROGRAMS[0] ? tokens : tokens2022).map(({ mint, amount, decimals }) => ({
      account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } },
    }));
  const existing = (address: string): unknown => {
    const account = accounts.get(address);
    return account ? { owner: account.owner, data: [base64.encode(account.data), 'base64'] } : null;
  };
  const fetch: FetchFn = (_url, init) => {
    const call = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Call;
    calls.push(call);
    const value =
      call.method === 'getTokenAccountsByOwner'
        ? holdings((call.params[1] as { programId: string }).programId)
        : (call.params[0] as string[]).map(existing);
    return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { value } }));
  };
  return { fetch, calls };
}

import type { HeldSwapFee, SwapFeeHolder } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { nearIntentsSymbol, nearIntentsTokens } from './coin-lists.ts';
import { readAnswer } from './shared.ts';

/** A public node of NEAR, without a key. */
export const NEAR_RPC = 'https://free.rpc.fastnear.com';
/** The contract that holds the coins of every account of NEAR Intents. */
const CONTRACT = 'intents.near';
/** An account of ours has a few; anybody can send it others, and their number must not grow a question without end. */
const MAX_TOKENS = 500;

/** What a view of a contract returns: the bytes of a JSON text. */
const View = z.object({ result: z.array(z.number().int().min(0).max(255)) });
const Owned = z.array(z.object({ token_id: z.string().min(1).max(500) }));
const Amounts = z.array(z.string().regex(/^\d+$/u));

export interface NearIntentsFeesOptions {
  /** Its public list of tokens. */
  readonly http: HttpClient;
  /** The chain itself. */
  readonly rpc: HttpClient;
}

/** Our fee on the swaps of NEAR Intents: a balance inside its contract, read from the chain. */
export class NearIntentsFees implements SwapFeeHolder {
  readonly id = 'near-intents';
  readonly #http: HttpClient;
  readonly #rpc: HttpClient;

  constructor({ http, rpc }: NearIntentsFeesOptions) {
    this.#http = http;
    this.#rpc = rpc;
  }

  async held(account: string): Promise<readonly HeldSwapFee[]> {
    const owned = await this.#view('mt_tokens_for_owner', Owned, { account_id: account, limit: MAX_TOKENS });
    if (owned.length === 0) return [];
    const known = new Map((await nearIntentsTokens(this.#http)).map((token) => [token.assetId, token]));
    const tokens = owned.flatMap(({ token_id: id }) => known.get(id) ?? []);
    if (tokens.length === 0) return [];
    const amounts = await this.#view('mt_batch_balance_of', Amounts, {
      account_id: account,
      token_ids: tokens.map(({ assetId }) => assetId),
    });
    if (amounts.length !== tokens.length) {
      throw new ProviderError(this.#rpc.service, 'invalid-response', 'balances of other tokens');
    }
    return tokens
      .map((token, at) => ({
        symbol: nearIntentsSymbol(token),
        decimals: token.decimals,
        units: BigInt(amounts[at] ?? 0),
      }))
      .filter(({ units }) => units > 0n);
  }

  async #view<S extends z.ZodType>(method: string, schema: S, args: object): Promise<z.infer<S>> {
    const answer = await jsonRpc(this.#rpc, NEAR_RPC, 'query', {
      request_type: 'call_function',
      finality: 'final',
      account_id: CONTRACT,
      method_name: method,
      args_base64: Buffer.from(JSON.stringify(args)).toString('base64'),
    });
    const { service } = this.#rpc;
    const { result } = readAnswer(service, View, answer, method);
    return readAnswer(service, schema, this.#json(Buffer.from(result).toString('utf8'), method), method);
  }

  #json(text: string, method: string): unknown {
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new ProviderError(this.#rpc.service, 'invalid-response', method, { cause: error });
    }
  }
}

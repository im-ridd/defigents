import type { AssetId, ChainId, LiveHoldingsReader, LiveHoldingsRequest } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { tokenAccounts, type TokenHolding } from './accounts.ts';
import { SOL, SOLANA_MAINNET, splToken } from './chain.ts';
import { lamportsOf } from './rpc-adapters.ts';

/** A few seconds after the transaction; the default (`finalized`) takes a quarter of a minute more. */
const COMMITMENT = 'confirmed';

export interface SolanaLiveHoldingsOptions {
  /** Adapter id, e.g. `solana-live`: one adapter per RPC service. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`, like every reader of Solana. */
  readonly http: HttpClient;
  readonly url: string;
}

/** An NFT: balances leave them out, so the live look does too, unless it is asked for. */
const isNft = (token: TokenHolding): boolean => token.raw === 1n && token.decimals === 0;

/** SOL and every token of a wallet from a Solana node, as soon as they are confirmed (ADR 0052). */
export class SolanaLiveHoldings implements LiveHoldingsReader {
  readonly id: string;
  readonly #options: SolanaLiveHoldingsOptions;

  constructor(options: SolanaLiveHoldingsOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async liveHoldings(request: LiveHoldingsRequest): Promise<ReadonlyMap<AssetId, bigint>> {
    return (await this.holdingsAndAccounts(request)).holdings;
  }

  async holdingsAndAccounts(
    request: LiveHoldingsRequest,
  ): Promise<{ readonly holdings: ReadonlyMap<AssetId, bigint>; readonly emptyAccounts: number }> {
    const { http, url } = this.#options;
    const { wallet, chain, tokens } = request;
    if (chain !== SOLANA_MAINNET || wallet.namespace !== 'solana') {
      throw new ProviderError(http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const [native, accounts] = await Promise.all([
      jsonRpc(http, url, 'getBalance', [wallet.address, { commitment: COMMITMENT }]),
      tokenAccounts(http, url, wallet.address, COMMITMENT),
    ]);
    // The node lists the tokens held: one asked and not listed is not held.
    const holdings = new Map<AssetId, bigint>(
      tokens.filter((token) => token.startsWith(`${SOLANA_MAINNET}/token:`)).map((token) => [token, 0n]),
    );
    holdings.set(SOL, lamportsOf(http.service, native));
    for (const token of accounts.tokens) {
      const asset = splToken(token.mint);
      if (!isNft(token) || holdings.has(asset)) holdings.set(asset, token.raw);
    }
    return { holdings, emptyAccounts: accounts.empty };
  }
}

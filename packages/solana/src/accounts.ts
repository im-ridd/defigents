import { jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { base58, base64 } from '@scure/base';
import { z } from 'zod';
import { TOKEN_PROGRAMS } from './chain.ts';
import { programAddress } from './program.ts';

/** What a wallet holds of a token: its accounts of the same mint added up, empty ones left out. */
export interface TokenHolding {
  readonly mint: string;
  readonly raw: bigint;
  readonly decimals: number;
}

/** A position of a DEX held as an NFT: the account where the DEX's program describes it. */
export interface NftPosition {
  readonly mint: string;
  readonly address: string;
  readonly data: Uint8Array;
}

const TokenAccountsSchema = z.object({
  value: z.array(
    z.object({
      account: z.object({
        data: z.object({
          parsed: z.object({
            info: z.object({
              mint: z.string(),
              tokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int().min(0).max(255) }),
            }),
          }),
        }),
      }),
    }),
  ),
});

const AccountsSchema = z.object({
  value: z.array(z.object({ owner: z.string(), data: z.tuple([z.string(), z.literal('base64')]) }).nullable()),
});

/**
 * The tokens of a wallet, from its accounts in both token programs, and how many of those accounts are empty;
 * `confirmed` sees them some seconds before the node's default.
 */
export async function tokenAccounts(
  http: HttpClient,
  url: string,
  owner: string,
  commitment?: 'confirmed',
): Promise<{ readonly tokens: TokenHolding[]; readonly empty: number }> {
  const byMint = new Map<string, TokenHolding>();
  let empty = 0;
  const config = { encoding: 'jsonParsed', ...(commitment === undefined ? {} : { commitment }) };
  for (const programId of TOKEN_PROGRAMS) {
    const raw = await jsonRpc(http, url, 'getTokenAccountsByOwner', [owner, { programId }, config]);
    const parsed = TokenAccountsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'token accounts');
    for (const { mint, tokenAmount } of parsed.data.value.map((entry) => entry.account.data.parsed.info)) {
      if (/^0+$/u.test(tokenAmount.amount)) empty += 1;
      // A wallet may hold several accounts of the same mint: they add up.
      const held = (byMint.get(mint)?.raw ?? 0n) + BigInt(tokenAmount.amount);
      if (held > 0n) byMint.set(mint, { mint, raw: held, decimals: tokenAmount.decimals });
    }
  }
  return { tokens: [...byMint.values()], empty };
}

export const tokenHoldings = async (
  http: HttpClient,
  url: string,
  owner: string,
  commitment?: 'confirmed',
): Promise<TokenHolding[]> => (await tokenAccounts(http, url, owner, commitment)).tokens;

/** Where the program of a DEX describes the position held by an NFT, the same way for Orca and Raydium. */
export const nftPositionAddress = (mint: string, program: string): string =>
  programAddress([new TextEncoder().encode('position'), base58.decode(mint)], program);

/** Accounts a node returns in one call, at most; all of them are of the same moment. */
export const ACCOUNTS_PER_CALL = 100;
/** The DEXs of the same snapshot ask for the same tokens. */
const HOLDINGS_MS = 60_000;
/** Where a mint account says its decimals, in both token programs. */
const DECIMALS_OFFSET = 44;

export interface SolanaAccountsOptions {
  /** Must be created with `preciseIntegers: true`, like every reader of Solana. */
  readonly http: HttpClient;
  readonly url: string;
  readonly clock?: Clock | undefined;
}

/** What the readers of Solana's DEXs need from the chain (ADR 0046): the tokens of a wallet and accounts. */
export class SolanaAccounts {
  readonly #http: HttpClient;
  readonly #url: string;
  readonly #clock: Clock;
  #recent: { readonly owner: string; readonly at: number; readonly tokens: TokenHolding[] } | undefined;

  constructor(options: SolanaAccountsOptions) {
    this.#http = options.http;
    this.#url = options.url;
    this.#clock = options.clock ?? systemClock;
  }

  get service(): string {
    return this.#http.service;
  }

  /** The tokens of a wallet; the last wallet read is remembered for a minute. */
  async holdings(owner: string): Promise<readonly TokenHolding[]> {
    const now = this.#clock.now();
    if (this.#recent?.owner === owner && now - this.#recent.at < HOLDINGS_MS) return this.#recent.tokens;
    const tokens = await tokenHoldings(this.#http, this.#url, owner);
    this.#recent = { owner, at: now, tokens };
    return tokens;
  }

  /** The accounts of a program at some addresses, in the same order; undefined where there is none. */
  async read(program: string, addresses: readonly string[]): Promise<(Uint8Array | undefined)[]> {
    const accounts = await this.#accounts(addresses);
    return accounts.map((account) => (account?.owner === program ? account.data : undefined));
  }

  /**
   * The positions of a DEX a wallet holds as NFTs: Orca and Raydium keep each one in an account
   * whose address comes from the NFT, so the wallet's single tokens are enough to find them.
   */
  async nftPositions(owner: string, program: string): Promise<NftPosition[]> {
    const nfts = (await this.holdings(owner))
      .filter((token) => token.raw === 1n && token.decimals === 0)
      .map(({ mint }) => ({ mint, address: nftPositionAddress(mint, program) }));
    const accounts = await this.read(
      program,
      nfts.map((nft) => nft.address),
    );
    return nfts.flatMap((nft, i) => {
      const data = accounts[i];
      return data === undefined ? [] : [{ ...nft, data }];
    });
  }

  /** Decimals of some tokens, from their mint accounts. */
  async decimals(mints: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const accounts = await this.#accounts(mints);
    return new Map(
      mints.map((mint, i) => {
        const decimals = accounts[i]?.data[DECIMALS_OFFSET];
        if (decimals === undefined) throw new ProviderError(this.service, 'invalid-response', 'mint account');
        return [mint, decimals];
      }),
    );
  }

  async #accounts(addresses: readonly string[]): Promise<({ owner: string; data: Uint8Array } | undefined)[]> {
    const out: ({ owner: string; data: Uint8Array } | undefined)[] = [];
    for (let i = 0; i < addresses.length; i += ACCOUNTS_PER_CALL) {
      const asked = addresses.slice(i, i + ACCOUNTS_PER_CALL);
      const raw = await jsonRpc(this.#http, this.#url, 'getMultipleAccounts', [asked, { encoding: 'base64' }]);
      const parsed = AccountsSchema.safeParse(raw);
      if (!parsed.success || parsed.data.value.length !== asked.length) {
        throw new ProviderError(this.service, 'invalid-response', 'accounts');
      }
      out.push(
        ...parsed.data.value.map((a) => (a === null ? undefined : { owner: a.owner, data: base64.decode(a.data[0]) })),
      );
    }
    return out;
  }
}

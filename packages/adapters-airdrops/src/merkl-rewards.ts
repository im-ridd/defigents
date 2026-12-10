import {
  amount,
  assetId,
  decimalFromNumber,
  evmChainId,
  isEvmChain,
  parseChainId,
  type ChainId,
  type ClaimableReward,
  type DecimalString,
  type RewardClaimsProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const MERKL_USERS_URL = 'https://api.merkl.xyz/v4/users';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const UNITS = z.string().regex(/^\d{1,78}$/);

const RewardSchema = z.object({
  distributionChainId: z.number().int().positive(),
  amount: UNITS,
  claimed: UNITS,
  pending: UNITS,
  token: z.object({
    chainId: z.number().int().positive(),
    address: z.string().regex(EVM_ADDRESS),
    decimals: z.number().int().min(0).max(255),
    symbol: z.string().min(1).max(40),
    price: z.number().nullish(),
  }),
});
type Reward = z.infer<typeof RewardSchema>;

const AnswerSchema = z.array(z.object({ rewards: z.array(z.unknown()) }));

export interface MerklRewardsOptions {
  readonly http: HttpClient;
}

const price = (value: number | null | undefined): DecimalString | null =>
  value === null || value === undefined || !Number.isFinite(value) || value <= 0 ? null : decimalFromNumber(value);

/** What is left of a reward; undefined when nothing is (all claimed, nothing pending). */
function toReward(raw: Reward): ClaimableReward | undefined {
  const { token } = raw;
  const left = BigInt(raw.amount) - BigInt(raw.claimed);
  const claimable = left > 0n ? left : 0n;
  const pending = BigInt(raw.pending);
  if (claimable === 0n && pending === 0n) return undefined;
  return {
    chainId: evmChainId(raw.distributionChainId),
    assetId: assetId(evmChainId(token.chainId), 'erc20', token.address),
    symbol: token.symbol,
    claimable: amount(claimable, token.decimals),
    pending: amount(pending, token.decimals),
    priceUsd: price(token.price),
  };
}

const rejected = (error: unknown): boolean => error instanceof ProviderError && error.kind === 'rejected';

/**
 * Merkl's rewards of an address (free, no key; Fase 2 A6): per token, what the published
 * distribution leaves to claim and what is pending for the next one. Merkl refuses a whole request
 * when one network is not served: then the networks are asked one at a time, and the ones refused
 * are not asked again.
 */
export class MerklRewards implements RewardClaimsProvider {
  readonly id = 'merkl-rewards';
  readonly source = 'merkl';
  readonly #http: HttpClient;
  /** Networks Merkl refused (EVM ids). */
  readonly #unserved = new Set<number>();

  constructor(options: MerklRewardsOptions) {
    this.#http = options.http;
  }

  async rewards(address: string, chains: readonly ChainId[]): Promise<readonly ClaimableReward[]> {
    if (!EVM_ADDRESS.test(address)) return [];
    const ids = [...new Set(chains.filter(isEvmChain).map((c) => Number(parseChainId(c).reference)))].filter(
      (id) => !this.#unserved.has(id),
    );
    if (ids.length === 0) return [];
    try {
      return await this.#read(address, ids);
    } catch (error) {
      if (!rejected(error)) throw error;
    }
    const rewards: ClaimableReward[] = [];
    const refused: number[] = [];
    for (const id of ids) {
      try {
        rewards.push(...(await this.#read(address, [id])));
      } catch (error) {
        if (!rejected(error)) throw error;
        refused.push(id);
      }
    }
    // Every network refused is not about networks (a changed API, a refused address): it fails.
    if (refused.length === ids.length) throw new ProviderError(this.#http.service, 'rejected', 'no network served');
    for (const id of refused) this.#unserved.add(id);
    return rewards;
  }

  async #read(address: string, ids: readonly number[]): Promise<ClaimableReward[]> {
    const url = `${MERKL_USERS_URL}/${address}/rewards?chainId=${ids.join(',')}`;
    const parsed = AnswerSchema.safeParse(await this.#http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'invalid rewards');
    const rewards: ClaimableReward[] = [];
    for (const item of parsed.data.flatMap((chain) => chain.rewards)) {
      // A token Merkl describes oddly (no decimals, an endless symbol) is left out, not the others.
      const raw = RewardSchema.safeParse(item);
      const reward = raw.success ? toReward(raw.data) : undefined;
      if (reward) rewards.push(reward);
    }
    return rewards;
  }
}

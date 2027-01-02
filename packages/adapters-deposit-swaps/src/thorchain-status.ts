import {
  WAITING_DEPOSIT_SWAP,
  type AssetId,
  type DepositSwapFollower,
  type DepositSwapProgress,
  type DepositSwapStage,
  type FollowedDepositSwap,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { positive, readAnswer } from './shared.ts';
import { fromThorchain, thorchainPair, type ThorchainCoin } from './thorchain-assets.ts';
import { ThorchainReference } from './thorchain-opening.ts';
import { THORCHAIN_NODE, ThorchainRefusal } from './thorchain.ts';

const Integer = z.string().regex(/^\d{1,40}$/u);
const Coin = z.object({ asset: z.string(), amount: Integer });
const Done = z.object({ completed: z.boolean() }).optional();
const Status = z.object({
  /** Missing until enough nodes have seen the deposit. */
  tx: z.object({ coins: z.array(Coin).min(1) }).optional(),
  planned_out_txs: z.array(z.object({ coin: Coin, refund: z.boolean() })).nullish(),
  out_txs: z
    .array(z.object({ id: z.string().min(1).max(200), coins: z.array(Coin).min(1), memo: z.string() }))
    .nullish(),
  stages: z.object({ inbound_finalised: Done, swap_finalised: Done }),
});
type Told = z.infer<typeof Status>;
type Sent = NonNullable<Told['out_txs']>[number];

/** A registration THORChain no longer has: nothing was ever sent for it. */
const UNKNOWN = /not found/iu;

export interface ThorchainStatusOptions {
  readonly id?: string;
  readonly http: HttpClient;
}

/** A transaction as its own network writes it: THORChain names them all in capitals, and without the 0x. */
function transactionOn(asset: AssetId, id: string): string {
  if (asset.startsWith('eip155:')) return `0x${id.toLowerCase()}`;
  return asset.startsWith('bip122:') || asset.startsWith('tron:') ? id.toLowerCase() : id;
}

function stageOf({ stages, planned_out_txs, out_txs }: Told): DepositSwapStage {
  const [planned, sent] = [planned_out_txs ?? [], out_txs ?? []];
  const isMore = stages.swap_finalised?.completed === false;
  const refundsAll = planned.length > 0 && planned.every(({ refund }) => refund);
  if (!isMore && planned.length > 0 && sent.length >= planned.length) return refundsAll ? 'refunded' : 'delivered';
  if (refundsAll) return 'refunding';
  return stages.inbound_finalised?.completed === true ? 'swapping' : 'received';
}

/** All that left in one coin for one reason, in the coin's units, with its last transaction. */
function paid(
  sent: readonly Sent[],
  coin: ThorchainCoin,
  memo: 'OUT:' | 'REFUND:',
): { readonly units: bigint | null; readonly tx: string | null } {
  const of = sent.filter((out) => out.memo.startsWith(memo) && out.coins[0]?.asset === coin.name);
  const total = of.reduce((sum, { coins }) => sum + BigInt(coins[0]?.amount ?? 0), 0n);
  const last = of.at(-1);
  return {
    units: positive(fromThorchain(total, coin.decimals).toString()),
    tx: last === undefined ? null : transactionOn(coin.asset, last.id),
  };
}

/**
 * Where a swap of THORChain stands (ADR 0068). Its address is everybody's, so it is found by its registration, which
 * names the deposit once the amount is recognised: one with other figures is never seen here.
 */
export class ThorchainStatus implements DepositSwapFollower {
  readonly id: string;
  readonly #http: HttpClient;

  constructor(options: ThorchainStatusOptions) {
    this.id = options.id ?? 'thorchain';
    this.#http = options.http;
  }

  /** The deposit THORChain recognised; undefined while there is none. */
  async #deposit({ reference }: FollowedDepositSwap, sell: ThorchainCoin): Promise<string | undefined> {
    const { service } = this.#http;
    const body = await this.#http.json({ url: `${THORCHAIN_NODE}/memo/${encodeURIComponent(reference)}` });
    const refusal = ThorchainRefusal.safeParse(body);
    if (refusal.success && UNKNOWN.test(refusal.data.message)) return undefined;
    const saved = readAnswer(service, ThorchainReference, body, 'registration');
    if (saved.registration_hash !== reference || saved.asset !== sell.name) {
      throw new ProviderError(service, 'invalid-response', 'the registration of another swap');
    }
    return saved.used_by_txs?.[0];
  }

  async progress(swap: FollowedDepositSwap): Promise<DepositSwapProgress> {
    const { service } = this.#http;
    const { sell, buy } = thorchainPair(swap.sell, swap.buy);
    const deposit = await this.#deposit(swap, sell);
    if (deposit === undefined) return WAITING_DEPOSIT_SWAP;
    const body = await this.#http.json({ url: `${THORCHAIN_NODE}/tx/status/${encodeURIComponent(deposit)}` });
    const told = readAnswer(service, Status, body, 'swap status');
    const received = told.tx?.coins[0];
    if (received !== undefined && received.asset !== sell.name) {
      throw new ProviderError(service, 'invalid-response', 'the status of another swap');
    }
    const stage = stageOf(told);
    const [payout, refund] = [paid(told.out_txs ?? [], buy, 'OUT:'), paid(told.out_txs ?? [], sell, 'REFUND:')];
    return {
      stage,
      received:
        received === undefined ? null : positive(fromThorchain(BigInt(received.amount), sell.decimals).toString()),
      refunded: refund.units,
      delivered: stage === 'delivered' ? payout.units : null,
      depositTx: transactionOn(swap.sell, deposit),
      payoutTx: stage === 'delivered' ? payout.tx : null,
      refundTx: refund.tx,
      // It does not say why.
      trouble: stage === 'refunding' || stage === 'refunded' ? 'other' : null,
    };
  }
}

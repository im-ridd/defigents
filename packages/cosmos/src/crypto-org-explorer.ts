import { classifyTransaction, type LedgerKind, type LedgerTransaction } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import type { CosmosChain } from './chain.ts';

/** Crypto.org's explorer API: every Cronos POS transaction since genesis, without a key (checked 2026-12-09). */
export const CRYPTO_ORG_EXPLORER_API = 'https://crypto.org/explorer/api/v1';

const Integer = z.string().regex(/^\d+$/);
const Coin = z.object({ denom: z.string(), amount: Integer });
const Coins = z.array(Coin);

const RowSchema = z.object({
  blockHeight: z.number().int().nonnegative(),
  blockTime: z.iso.datetime({ offset: true }),
  hash: z.string().regex(/^[0-9A-F]{64}$/),
  success: z.boolean(),
  fee: Coins,
  feePayer: z.string(),
  messages: z.array(z.object({ type: z.string(), content: z.record(z.string(), z.unknown()) })).nullish(),
});
export type ExplorerTx = z.infer<typeof RowSchema>;
const PageSchema = z.object({
  result: z.array(RowSchema),
  pagination: z.object({ total_page: z.number().int().nonnegative() }),
});

/**
 * Transactions older than the node keeps, from an indexer that has them all: one page of the
 * address's transactions, oldest first (pages stay put as new transactions are added at the end).
 */
export interface CosmosArchive {
  page(address: string, page: number, source: string): Promise<{ transactions: LedgerTransaction[]; last: boolean }>;
}

/** What one message did to the wallet's coin. */
interface Effect {
  readonly delta: bigint;
  /** Coins paid by the distribution module (claimed rewards and commission). */
  readonly reward: bigint;
  /** A message the wallet only received by (a payment, an IBC transfer in): someone else signed it. */
  readonly incoming: boolean;
  readonly staking: boolean;
  readonly counterparty?: string | undefined;
}

const NOTHING: Effect = { delta: 0n, reward: 0n, incoming: false, staking: false };

const sumOf = (coins: readonly z.infer<typeof Coin>[] | undefined, denom: string): bigint =>
  (coins ?? []).filter((c) => c.denom === denom).reduce((total, c) => total + BigInt(c.amount), 0n);

/** One coin or a list of them (the explorer writes `autoClaimedRewards` either way). */
const OneOrMany = z.union([Coin.transform((c) => [c]), Coins]).nullish();

const Send = z.object({ fromAddress: z.string(), toAddress: z.string(), amount: Coins });
const MultiSend = z.object({
  inputs: z.array(z.object({ address: z.string(), coins: Coins.optional(), amount: Coins.optional() })),
  outputs: z.array(z.object({ address: z.string(), coins: Coins.optional(), amount: Coins.optional() })),
});
const Withdraw = z.object({
  delegatorAddress: z.string().optional(),
  recipientAddress: z.string().nullish(),
  amount: Coins.nullish(),
});
const Delegation = z.object({ delegatorAddress: z.string(), autoClaimedRewards: OneOrMany });
const IbcOut = z.object({ params: z.object({ sender: z.string(), receiver: z.string(), token: Coin }) });
const IbcIn = z.object({
  params: z.object({
    maybeMsgTransfer: z
      .object({ receiver: z.string(), sender: z.string(), denom: z.string(), amount: Integer, success: z.boolean() })
      .nullish(),
  }),
});

type Handler = (content: unknown, address: string, denom: string) => Effect;

function send(content: unknown, address: string, denom: string): Effect {
  const m = Send.safeParse(content);
  if (!m.success) return NOTHING;
  const { fromAddress, toAddress } = m.data;
  const value = sumOf(m.data.amount, denom);
  const delta = (toAddress === address ? value : 0n) - (fromAddress === address ? value : 0n);
  const sent = fromAddress === address;
  return { ...NOTHING, delta, incoming: !sent, counterparty: sent ? toAddress : fromAddress };
}

function multiSend(content: unknown, address: string, denom: string): Effect {
  const m = MultiSend.safeParse(content);
  if (!m.success) return NOTHING;
  const mine = (rows: typeof m.data.inputs) =>
    rows.filter((r) => r.address === address).reduce((t, r) => t + sumOf(r.coins ?? r.amount, denom), 0n);
  const sent = m.data.inputs.some((r) => r.address === address);
  return { ...NOTHING, delta: mine(m.data.outputs) - mine(m.data.inputs), incoming: !sent };
}

/** Rewards or commission claimed: paid to the recipient (the delegator when none is set). */
function withdraw(content: unknown, address: string, denom: string): Effect {
  const m = Withdraw.safeParse(content);
  if (!m.success) return NOTHING;
  // A failed claim names no recipient (an empty one).
  const recipient = m.data.recipientAddress ?? '';
  const to = recipient === '' ? m.data.delegatorAddress : recipient;
  const value = to === address ? sumOf(m.data.amount ?? [], denom) : 0n;
  return { ...NOTHING, delta: value, reward: value, staking: true };
}

/** Delegating moves nothing (staked coins stay the wallet's), but it claims the rewards so far. */
function delegation(content: unknown, address: string, denom: string): Effect {
  const m = Delegation.safeParse(content);
  if (!m.success || m.data.delegatorAddress !== address) return { ...NOTHING, staking: true };
  const value = sumOf(m.data.autoClaimedRewards ?? [], denom);
  return { ...NOTHING, delta: value, reward: value, staking: true };
}

function ibcOut(content: unknown, address: string, denom: string): Effect {
  const m = IbcOut.safeParse(content);
  if (!m.success || m.data.params.sender !== address) return NOTHING;
  const value = sumOf([m.data.params.token], denom);
  return { ...NOTHING, delta: -value, counterparty: m.data.params.receiver };
}

/** The chain's coin coming home over IBC: its denomination traced through one channel. */
function ibcIn(content: unknown, address: string, denom: string): Effect {
  const transfer = IbcIn.safeParse(content).data?.params.maybeMsgTransfer;
  if (transfer?.receiver !== address) return { ...NOTHING, incoming: true };
  const home = new RegExp(String.raw`^transfer/channel-\d+/${denom}$`).test(transfer.denom);
  const value = transfer.success && home ? BigInt(transfer.amount) : 0n;
  return { ...NOTHING, delta: value, incoming: true, counterparty: transfer.sender };
}

const STAKING_ONLY: Handler = () => ({ ...NOTHING, staking: true });

const HANDLERS: Readonly<Record<string, Handler>> = {
  '/cosmos.bank.v1beta1.MsgSend': send,
  '/cosmos.bank.v1beta1.MsgMultiSend': multiSend,
  '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward': withdraw,
  '/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission': withdraw,
  '/cosmos.staking.v1beta1.MsgDelegate': delegation,
  '/cosmos.staking.v1beta1.MsgUndelegate': delegation,
  '/cosmos.staking.v1beta1.MsgBeginRedelegate': delegation,
  '/cosmos.staking.v1beta1.MsgCreateValidator': STAKING_ONLY,
  '/ibc.applications.transfer.v1.MsgTransfer': ibcOut,
  '/ibc.core.channel.v1.MsgRecvPacket': ibcIn,
};

function kindOf(tx: ExplorerTx, movements: LedgerTransaction['movements'], effects: readonly Effect[]): LedgerKind {
  if (!tx.success) return 'failed';
  const delta = movements[0]?.delta ?? 0n;
  const reward = effects.reduce((total, e) => total + e.reward, 0n);
  if (delta > 0n && reward === delta) return 'reward';
  if (delta === 0n && effects.some((e) => e.staking)) return 'stake';
  return classifyTransaction('success', movements);
}

/** Who paid the fee: the payer named, else the signer, i.e. the wallet unless it only received. */
function paidFee(tx: ExplorerTx, address: string, effects: readonly Effect[]): boolean {
  if (tx.feePayer !== '') return tx.feePayer === address;
  return effects.some((e) => !e.incoming);
}

/**
 * What a transaction listed by the explorer did to the wallet's coin (ADR 0024): the explorer keeps
 * the messages, not the events, so each message is read by its type. Coins delegated stay the
 * wallet's; claims (and the rewards a delegation change claims) are rewards. Messages run by
 * someone else on the wallet's behalf (authz) are not decoded: their effect is left to the balance
 * reconciliation.
 */
export function explorerMovements(
  tx: ExplorerTx,
  address: string,
  chain: CosmosChain,
  source: string,
): LedgerTransaction {
  const effects = (tx.messages ?? []).map((m) => HANDLERS[m.type]?.(m.content, address, chain.denom) ?? NOTHING);
  const delta = tx.success ? effects.reduce((total, e) => total + e.delta, 0n) : 0n;
  const fee = paidFee(tx, address, effects) ? sumOf(tx.fee, chain.denom) : 0n;
  const movements = delta === 0n ? [] : [{ assetId: chain.native, delta }];
  return {
    chainId: chain.chainId,
    hash: tx.hash,
    blockNumber: BigInt(tx.blockHeight),
    timestamp: new Date(tx.blockTime),
    status: tx.success ? 'success' : 'failed',
    movements,
    fee: fee > 0n ? fee : null,
    feeAsset: chain.native,
    counterparty: effects.find((e) => e.counterparty !== undefined)?.counterparty ?? null,
    kind: kindOf(tx, movements, effects),
    complete: true,
    source,
  };
}

export interface CryptoOrgExplorerOptions {
  readonly http: HttpClient;
  readonly chain: CosmosChain;
  readonly baseUrl?: string | undefined;
  /** Transactions per page (the API takes up to 100). */
  readonly pageSize?: number | undefined;
}

/** Cronos POS's whole history from crypto.org's explorer, for what the public nodes no longer keep. */
export class CryptoOrgExplorer implements CosmosArchive {
  readonly #options: CryptoOrgExplorerOptions;

  constructor(options: CryptoOrgExplorerOptions) {
    this.#options = options;
  }

  async page(
    address: string,
    page: number,
    source: string,
  ): Promise<{ transactions: LedgerTransaction[]; last: boolean }> {
    const { http, chain } = this.#options;
    const params = new URLSearchParams({
      limit: String(this.#options.pageSize ?? 100),
      page: String(page),
      order: 'height.asc',
    });
    const base = this.#options.baseUrl ?? CRYPTO_ORG_EXPLORER_API;
    const raw = await http.json({ url: `${base}/accounts/${address}/transactions?${params.toString()}` });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'account transactions');
    return {
      transactions: parsed.data.result.map((tx) => explorerMovements(tx, address, chain, source)),
      last: page >= parsed.data.pagination.total_page,
    };
  }
}

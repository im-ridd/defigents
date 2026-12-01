import {
  assetId,
  classifyTransaction,
  netMovements,
  type AssetId,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { toEventSelector } from 'viem';
import type { EvmChain } from '../chains.ts';

/**
 * Rebuilds what a transaction did to one wallet from the chain itself (research §8, ADR 0017):
 * the receipt's Transfer and wrap events, the transaction value and the fee. Native coins moved
 * by contracts (refunds, unwraps) leave no event: they come from the wallet's balance change
 * across the block, measured by the caller.
 */
const TRANSFER = toEventSelector('Transfer(address,address,uint256)');
const WRAP = toEventSelector('Deposit(address,uint256)');
const UNWRAP = toEventSelector('Withdrawal(address,uint256)');
/** zkSync: ETH credited by the bootloader (deposits from L1 and their gas refund) emits Mint, not Transfer. */
const MINT = toEventSelector('Mint(address,uint256)');

export interface RawLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export interface RawEvmTransaction {
  readonly hash: string;
  readonly from: string;
  readonly to: string | null;
  readonly value: bigint;
  readonly blockNumber: bigint;
}

export interface RawEvmReceipt {
  readonly success: boolean;
  readonly gasUsed: bigint;
  readonly effectiveGasPrice: bigint;
  /** L1 data fee of OP Stack and Scroll receipts, not part of gasUsed × price there. */
  readonly l1Fee?: bigint | undefined;
  readonly logs: readonly RawLog[];
}

export interface RebuildInput {
  readonly chain: EvmChain;
  /** Lowercase wallet address. */
  readonly owner: string;
  readonly tx: RawEvmTransaction;
  readonly receipt: RawEvmReceipt;
  readonly timestamp: Date;
  /**
   * The wallet's native balance change across the block (balance at the block minus balance at
   * the block before); undefined when it was not measured.
   */
  readonly nativeDelta?: bigint | undefined;
  /** False when the native movements may be incomplete (see LedgerTransaction.complete). */
  readonly nativeExact: boolean;
  readonly source: string;
}

const lower = (value: string): string => value.toLowerCase();
const topicAddress = (topic: string | undefined): string => (topic ? `0x${topic.slice(26)}`.toLowerCase() : '');

function amountOf(data: string): bigint {
  try {
    return data === '0x' || data === '' ? 0n : BigInt(data);
  } catch {
    return 0n;
  }
}

function tokenAsset(chain: EvmChain, address: string): AssetId {
  const token = lower(address);
  if (chain.nativeViaLogs?.token === token || chain.nativeAliases.includes(token)) return chain.nativeAsset;
  return assetId(chain.chainId, 'erc20', token);
}

interface LogMovement extends LedgerMovement {
  readonly counterparty: string;
}

/** An ERC-20 Transfer touching the wallet (ERC-721 Transfers have 4 topics and are skipped). */
function transferMovement(chain: EvmChain, owner: string, log: RawLog, amount: bigint): LogMovement | undefined {
  if (log.topics[0] !== TRANSFER || log.topics.length !== 3) return undefined;
  const from = topicAddress(log.topics[1]);
  const to = topicAddress(log.topics[2]);
  const asset = tokenAsset(chain, log.address);
  if (from === owner && to !== owner) return { assetId: asset, delta: -amount, counterparty: to };
  if (to === owner && from !== owner) return { assetId: asset, delta: amount, counterparty: from };
  return undefined;
}

/** Wrapping or unwrapping the native coin by the wallet (no Transfer event is emitted). */
function wrapMovement(chain: EvmChain, owner: string, log: RawLog, amount: bigint): LogMovement | undefined {
  const contract = lower(log.address);
  if (chain.wrappedNative !== contract || topicAddress(log.topics[1]) !== owner) return undefined;
  const wrapped = assetId(chain.chainId, 'erc20', contract);
  if (log.topics[0] === WRAP) return { assetId: wrapped, delta: amount, counterparty: contract };
  if (log.topics[0] === UNWRAP) return { assetId: wrapped, delta: -amount, counterparty: contract };
  return undefined;
}

/** Native coin minted to the wallet on chains that account for it in logs (zkSync deposits from L1). */
function mintMovement(chain: EvmChain, owner: string, log: RawLog, amount: bigint): LogMovement | undefined {
  const token = chain.nativeViaLogs?.token;
  if (token === undefined || lower(log.address) !== token || log.topics[0] !== MINT) return undefined;
  if (topicAddress(log.topics[1]) !== owner) return undefined;
  return { assetId: chain.nativeAsset, delta: amount, counterparty: token };
}

/** Fungible movements of the wallet in the receipt logs. */
function logMovements(chain: EvmChain, owner: string, logs: readonly RawLog[]): LogMovement[] {
  return logs.flatMap((log) => {
    const amount = amountOf(log.data);
    if (amount === 0n) return [];
    const movement =
      transferMovement(chain, owner, log, amount) ??
      wrapMovement(chain, owner, log, amount) ??
      mintMovement(chain, owner, log, amount);
    return movement ? [movement] : [];
  });
}

function counterpartyOf(tx: RawEvmTransaction, sender: boolean): string | null {
  if (!sender) return lower(tx.from);
  return tx.to === null ? null : lower(tx.to);
}

/** zkSync: the fee is what the wallet sent to the bootloader minus the refund it got back. */
function zkSyncFee(collector: string, nativeMoves: readonly LogMovement[]): bigint {
  return nativeMoves.filter((m) => m.counterparty === collector).reduce((fee, m) => fee - m.delta, 0n);
}

/** Native coin moved outside the logs: from the measured balance change, or the transaction value. */
function nativeMovement(input: RebuildInput, sender: boolean, fee: bigint | null): bigint {
  if (input.nativeDelta !== undefined) return input.nativeDelta + (fee ?? 0n);
  if (!input.receipt.success) return 0n;
  if (sender) return -input.tx.value;
  return input.tx.to !== null && lower(input.tx.to) === input.owner ? input.tx.value : 0n;
}

export function rebuildTransaction(input: RebuildInput): LedgerTransaction {
  const { chain, owner, tx, receipt } = input;
  const sender = lower(tx.from) === owner;
  // A failed transaction moved nothing, but on zkSync its fee is still in the logs.
  const logged = logMovements(chain, owner, receipt.logs);
  const moves = receipt.success ? logged : [];
  let fee: bigint | null;
  let movements: LedgerMovement[];
  const collector = chain.nativeViaLogs?.feeCollector;
  if (collector !== undefined) {
    const feeMoves = logged.filter((m) => m.counterparty === collector && m.assetId === chain.nativeAsset);
    fee = sender ? zkSyncFee(collector, feeMoves) : null;
    movements = moves.filter((m) => !feeMoves.includes(m));
  } else {
    fee = sender ? receipt.gasUsed * receipt.effectiveGasPrice + (receipt.l1Fee ?? 0n) : null;
    movements = [...moves, { assetId: chain.nativeAsset, delta: nativeMovement(input, sender, fee) }];
  }
  const net = netMovements(movements.map(({ assetId: id, delta }) => ({ assetId: id, delta })));
  const status = receipt.success ? 'success' : 'failed';
  return {
    chainId: chain.chainId,
    hash: lower(tx.hash),
    blockNumber: tx.blockNumber,
    timestamp: input.timestamp,
    status,
    movements: net,
    fee,
    feeAsset: chain.nativeAsset,
    counterparty: counterpartyOf(tx, sender),
    kind: classifyTransaction(status, net),
    complete: collector !== undefined || input.nativeExact,
    source: input.source,
  };
}

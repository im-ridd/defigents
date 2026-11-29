import { toEventSelector, type Hex } from 'viem';
import { normalizeEvmToken, chainById } from '../chains.ts';
import { NATIVE, type TokenKey } from '../types.ts';
import { toBigInt } from '../util.ts';
import type { InternalTransfer, Movement, RawLog, RawReceipt, RawTx } from './ports.ts';

const TRANSFER = toEventSelector('Transfer(address,address,uint256)');
const WRAP = toEventSelector('Deposit(address,uint256)');
const UNWRAP = toEventSelector('Withdrawal(address,uint256)');

/** Wrapped native tokens: their Deposit/Withdrawal events move value without a Transfer event. */
const WRAPPED_NATIVE: Record<string, string> = {
  ethereum: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  arbitrum: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
  optimism: '0x4200000000000000000000000000000000000006',
  base: '0x4200000000000000000000000000000000000006',
  unichain: '0x4200000000000000000000000000000000000006',
  zksync: '0x5aea5775959fbc2557cc8789bc1bf90a239d9a91',
  polygon: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  bnb: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
};

/**
 * zkSync moves native ETH through an ERC-20-like system contract that emits Transfer events,
 * and pays fees to the bootloader: those transfers are the fee, not a movement.
 */
const NATIVE_TOKEN_CONTRACT: Record<string, string> = { zksync: '0x000000000000000000000000000000000000800a' };
const FEE_COLLECTOR: Record<string, string> = { zksync: '0x0000000000000000000000000000000000008001' };

function topicAddress(topic: Hex | undefined): string {
  return topic ? `0x${topic.slice(26)}`.toLowerCase() : '';
}

function tokenOf(chain: string, address: string): TokenKey {
  return address === NATIVE_TOKEN_CONTRACT[chain] ? NATIVE : normalizeEvmToken(chainById(chain), address);
}

export interface RebuiltMovements {
  movements: Movement[];
  /** Fee paid by the owner in native units; undefined when someone else sent the tx. */
  feeWei: bigint | undefined;
}

export function rebuildMovements(
  chain: string,
  owner: string,
  tx: RawTx,
  receipt: RawReceipt,
  internal: readonly InternalTransfer[] | undefined,
): RebuiltMovements {
  const movements: Movement[] = [];
  const nativeViaLogs = NATIVE_TOKEN_CONTRACT[chain] !== undefined;
  if (receipt.success && !nativeViaLogs) addNative(movements, owner, tx, internal ?? []);
  if (receipt.success) for (const log of receipt.logs) addLogMovement(movements, chain, owner, log);
  const feeMoves = movements.filter((m) => m.counterparty === FEE_COLLECTOR[chain]);
  const kept = movements.filter((m) => m.counterparty !== FEE_COLLECTOR[chain]);
  return { movements: kept, feeWei: computeFee(chain, owner, tx, receipt, feeMoves) };
}

function addNative(movements: Movement[], owner: string, tx: RawTx, internal: readonly InternalTransfer[]): void {
  if (tx.from === owner && tx.value > 0n) {
    movements.push({ token: NATIVE, direction: 'out', raw: tx.value, counterparty: tx.to ?? '', origin: 'tx-value' });
  }
  for (const t of internal) {
    if (t.to === owner) movements.push({ token: NATIVE, direction: 'in', raw: t.value, counterparty: t.from, origin: 'internal' });
    if (t.from === owner) movements.push({ token: NATIVE, direction: 'out', raw: t.value, counterparty: t.to, origin: 'internal' });
  }
}

function addLogMovement(movements: Movement[], chain: string, owner: string, log: RawLog): void {
  const [selector, first, second] = log.topics;
  const amount = toBigInt(log.data) ?? 0n;
  if (amount === 0n) return;
  // ERC-20 Transfer has 3 topics; ERC-721 has 4 (token id indexed) and is not a fungible movement.
  if (selector === TRANSFER && log.topics.length === 3) {
    const from = topicAddress(first);
    const to = topicAddress(second);
    const token = tokenOf(chain, log.address);
    if (from === owner && to !== owner) movements.push({ token, direction: 'out', raw: amount, counterparty: to, origin: 'log' });
    if (to === owner && from !== owner) movements.push({ token, direction: 'in', raw: amount, counterparty: from, origin: 'log' });
    return;
  }
  if (log.address !== WRAPPED_NATIVE[chain] || topicAddress(first) !== owner) return;
  if (selector === WRAP) movements.push({ token: log.address, direction: 'in', raw: amount, counterparty: log.address, origin: 'log' });
  if (selector === UNWRAP) movements.push({ token: log.address, direction: 'out', raw: amount, counterparty: log.address, origin: 'log' });
}

function computeFee(chain: string, owner: string, tx: RawTx, receipt: RawReceipt, feeMoves: readonly Movement[]): bigint | undefined {
  if (tx.from !== owner) return undefined;
  if (FEE_COLLECTOR[chain]) {
    return feeMoves.reduce((sum, m) => sum + (m.direction === 'out' ? m.raw : -m.raw), 0n);
  }
  return receipt.gasUsed * receipt.effectiveGasPrice + (receipt.l1Fee ?? 0n);
}

export function netMovements(movements: readonly { token: TokenKey; direction: 'in' | 'out'; raw: bigint }[]): Map<TokenKey, bigint> {
  const net = new Map<TokenKey, bigint>();
  for (const m of movements) net.set(m.token, (net.get(m.token) ?? 0n) + (m.direction === 'in' ? m.raw : -m.raw));
  for (const [token, value] of net) if (value === 0n) net.delete(token);
  return net;
}

export function sameNet(a: ReadonlyMap<TokenKey, bigint>, b: ReadonlyMap<TokenKey, bigint>): boolean {
  if (a.size !== b.size) return false;
  for (const [token, value] of a) if (b.get(token) !== value) return false;
  return true;
}

import { toHex } from '../../keys/bytes.ts';
import { ARCH_EXCHANGE } from './network.ts';
import { taggedHash } from './signing.ts';
import { flag, fromHex, join, u16, u32, u64, u8 } from './wire.ts';

/** The messages the exchange reads, as it hashes them: a tag per kind, then the fields in Borsh. */

export type ArchOrderKind =
  | { type: 'market' }
  | { type: 'limit' }
  /** Rests until the mark is at the price or beyond it, then fills within the order's limit. */
  | { type: 'trigger'; trigger_price: number; above: boolean };

export interface ArchOrderMessage {
  account: string;
  market: number;
  side: 'buy' | 'sell';
  lots: number;
  kind: ArchOrderKind;
  /** The worst price accepted, in units of the collateral (10^-6) per lot. */
  limit_price: number;
  reduce_only: boolean;
  expires_at_ms: number;
  nonce: number;
  /** Collateral set aside for an isolated position; zero for cross margin. */
  isolated_margin: number;
}

function kindBytes(kind: ArchOrderKind): Uint8Array {
  switch (kind.type) {
    case 'market':
      return u8(0);
    case 'limit':
      return u8(2);
    case 'trigger':
      return join(u8(3), u64(kind.trigger_price), flag(kind.above));
  }
}

function orderBytes(o: ArchOrderMessage): Uint8Array {
  return join(
    ...[fromHex(o.account), u16(o.market), u8(o.side === 'buy' ? 0 : 1), u64(o.lots), kindBytes(o.kind)],
    ...[u64(o.limit_price), flag(o.reduce_only), u64(o.expires_at_ms), u64(o.nonce), u64(o.isolated_margin)],
  );
}

const digestOf = (tag: string, ...fields: readonly Uint8Array[]): Uint8Array =>
  taggedHash(`arch-perps/${tag}/v1`, fromHex(ARCH_EXCHANGE), ...fields);

export const orderDigest = (order: ArchOrderMessage): Uint8Array => digestOf('order', orderBytes(order));

/** Zero for an exit that is not there. */
export const orderWithExitsDigest = (order: ArchOrderMessage, takeProfit: number, stopLoss: number): Uint8Array =>
  digestOf('order-with-exits', orderBytes(order), u64(takeProfit), u64(stopLoss));

export const cancelDigest = (m: { account: string; order_id: number }): Uint8Array =>
  digestOf('cancel', fromHex(m.account), u64(m.order_id));

/** A negative `delta` takes margin out of the position. */
export const marginDigest = (m: { account: string; market: number; delta: number; nonce: number }): Uint8Array =>
  digestOf('margin', fromHex(m.account), u16(m.market), u64(m.delta), u64(m.nonce));

export const leverageDigest = (m: {
  account: string;
  market: number;
  leverage_x100: number;
  nonce: number;
}): Uint8Array => digestOf('leverage', fromHex(m.account), u16(m.market), u32(m.leverage_x100), u64(m.nonce));

export interface ArchKeyApproval {
  account: string;
  agent: string;
  valid_until_ms: number;
  expires_at_ms: number;
  nonce: number;
}

/** The two below are for the wallet's own key, which signs them as text. */
export const approveKeyText = (m: ArchKeyApproval): string =>
  toHex(
    digestOf(
      'api-key-approve',
      ...[fromHex(m.account), fromHex(m.agent), u64(m.valid_until_ms), u64(m.expires_at_ms), u64(m.nonce)],
    ),
  );

export const revokeKeyText = (m: Omit<ArchKeyApproval, 'valid_until_ms'>): string =>
  toHex(digestOf('api-key-revoke', ...[fromHex(m.account), fromHex(m.agent), u64(m.expires_at_ms), u64(m.nonce)]));

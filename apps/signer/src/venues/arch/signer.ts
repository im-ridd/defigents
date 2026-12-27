import { schnorr } from '@noble/curves/secp256k1';
import { ActionRefusedError } from '../../errors.ts';
import { wipe } from '../../keys/bytes.ts';
import { archAddressFromPrivateKey } from '../../keys/derivation.ts';
import type { SigningKeys } from '../../keys/index.ts';
import type { VenueRef } from '../../vault/key-store.ts';
import type { SignatureUsage, VenueContext } from '../context.ts';
import type { Packable } from '../hyperliquid/msgpack.ts';
import type { AgentTerms, SignedVenueAction, TradingKey, VenueScheme } from '../types.ts';
import { archCancelSchema, archOrderSchema, judgedArch, type ArchOrder } from './actions.ts';
import {
  approveKeyText,
  cancelDigest,
  leverageDigest,
  marginDigest,
  orderDigest,
  orderWithExitsDigest,
  revokeKeyText,
  type ArchOrderMessage,
} from './messages.ts';
import { APPROVAL_WINDOW_MS, KEY_LIFE_MS } from './network.ts';
import { signDigest, signText } from './signing.ts';

/** How many of the wallet's earlier trading keys a new one revokes, among those the exchange still lists. */
const REVOKED_KEYS = 8;
/** The exchange keeps an order for 120 days at most, and one to fill now must not arrive late. */
const MAX_ORDER_LIFE_MS = 120 * 86_400_000;
const MAX_MARKET_LIFE_MS = 60_000;

/** The wallet's own key on Arch, only where the wallet has a phrase. */
export function archKey(keys: SigningKeys): TradingKey {
  if (!keys.arch) throw new ActionRefusedError('this wallet has no recovery phrase, so it has no account on Arch');
  return keys.arch;
}

function checkOrder(action: ArchOrder, now: number): void {
  if (action.type !== 'arch-order' && action.type !== 'arch-order-with-exits') return;
  const longest = action.kind.type === 'market' ? MAX_MARKET_LIFE_MS : MAX_ORDER_LIFE_MS;
  const ahead = action.expires_at_ms - now;
  if (ahead <= 0 || ahead > longest) throw new ActionRefusedError('the order lives too long, or not at all');
  if (action.type === 'arch-order' && action.reduce_only && action.isolated_margin !== 0) {
    throw new ActionRefusedError('an order that only closes brings no margin');
  }
  if (action.type === 'arch-order-with-exits' && action.take_profit === 0 && action.stop_loss === 0) {
    throw new ActionRefusedError('a take profit or a stop is missing');
  }
}

/** The body for the exchange, written from what was checked, and what the key signs. */
function written(action: ArchOrder, account: string, nonce: number): { body: Packable; digest: Uint8Array } {
  switch (action.type) {
    case 'arch-order':
    case 'arch-order-with-exits': {
      const order: ArchOrderMessage = {
        account,
        market: action.market,
        side: action.side,
        lots: action.lots,
        kind: action.kind,
        limit_price: action.limit_price,
        reduce_only: action.type === 'arch-order' && action.reduce_only,
        expires_at_ms: action.expires_at_ms,
        nonce,
        isolated_margin: action.isolated_margin,
      };
      if (action.type === 'arch-order') return { body: { ...order }, digest: orderDigest(order) };
      const { take_profit, stop_loss } = action;
      return {
        body: { order: { ...order }, take_profit, stop_loss },
        digest: orderWithExitsDigest(order, take_profit, stop_loss),
      };
    }
    case 'arch-margin': {
      const body = { account, market: action.market, delta: action.delta, nonce };
      return { body, digest: marginDigest(body) };
    }
    case 'arch-leverage': {
      const body = { account, market: action.market, leverage_x100: action.leverage * 100, nonce };
      return { body, digest: leverageDigest(body) };
    }
  }
}

const refused = (message: string) => (): Promise<never> => Promise.reject(new ActionRefusedError(message));

/**
 * Orders and trading keys on Arch (ADR 0060). A trading key signs orders and cannot withdraw; the wallet's
 * own key approves it, for thirty days at most, and renews it. The money moves with transactions of the
 * wallet (`createArchAccountSigner`).
 */
export function createArchSigner(context: VenueContext): VenueScheme {
  const { store } = context;

  /** Every reason an action may be refused for; what it uses of the caps comes from its orders. */
  const allowAll = async (ref: VenueRef, mandateId: string | null, action: ArchOrder, now: Date) => {
    let usage: SignatureUsage = {};
    for (const judged of judgedArch(action))
      usage = { ...usage, ...(await context.allow(ref, mandateId, judged, now)) };
    return usage;
  };

  /** The wallet approves `agent` for as long as the exchange allows; approved again, the key is renewed. */
  const approve = async (
    ref: VenueRef,
    main: TradingKey,
    agent: string,
    nonce: number,
    now: Date,
  ): Promise<SignedVenueAction> => {
    const body = {
      account: main.address,
      agent,
      valid_until_ms: now.getTime() + KEY_LIFE_MS,
      expires_at_ms: now.getTime() + APPROVAL_WINDOW_MS,
      nonce,
    };
    await context.record(ref, 'venue-agent', now);
    const signature = signText(main.privateKey, approveKeyText(body));
    return {
      action: { type: 'approve-key', body },
      nonce,
      signature,
      expiresAfter: body.expires_at_ms,
      signer: main.address,
    };
  };

  const revoke = async (
    ref: VenueRef,
    main: TradingKey,
    agent: string,
    nonce: number,
    now: Date,
  ): Promise<SignedVenueAction> => {
    const body = { account: main.address, agent, expires_at_ms: now.getTime() + APPROVAL_WINDOW_MS, nonce };
    await context.record(ref, 'venue-agent', now);
    const signature = signText(main.privateKey, revokeKeyText(body));
    return {
      action: { type: 'revoke-key', body },
      nonce,
      signature,
      expiresAfter: body.expires_at_ms,
      signer: main.address,
    };
  };

  const required = (terms: AgentTerms | undefined): AgentTerms => {
    if (!terms) throw new ActionRefusedError('the keys the account has on the exchange are missing');
    return terms;
  };

  return {
    order: (ref, { action, mandateId }) =>
      context.inTurn(ref, async () => {
        const parsed = archOrderSchema.safeParse(action);
        if (!parsed.success) throw new ActionRefusedError('not an order action of Arch');
        const now = context.now();
        checkOrder(parsed.data, now.getTime());
        const usage = await allowAll(ref, mandateId, parsed.data, now);
        const main = archKey(await context.signingKeys(ref));
        const key = await context.tradingKey(ref);
        // The exchange wants microseconds: the number grows with the clock and stays under 2^53.
        const nonce = await store.nextNonce(ref, key.address, now.getTime() * 1000);
        await context.record(ref, 'venue-order', now, usage);
        const { body, digest } = written(parsed.data, main.address, nonce);
        const signature = signDigest(key.privateKey, digest);
        return { action: { type: parsed.data.type, body }, nonce, signature, expiresAfter: null, signer: key.address };
      }),

    // Never paused, never in a mandate: a cancel only lowers the risk.
    async cancel(ref, { action }) {
      const parsed = archCancelSchema.safeParse(action);
      if (!parsed.success) throw new ActionRefusedError('not a cancel action of Arch');
      const now = context.now();
      await context.paused(ref);
      const main = archKey(await context.signingKeys(ref));
      const key = await context.tradingKey(ref);
      await context.record(ref, 'venue-cancel', now);
      const body = { account: main.address, order_id: parsed.data.order_id };
      const signature = signDigest(key.privateKey, cancelDigest(body));
      // The exchange asks no nonce of a cancel.
      return {
        action: { type: 'arch-cancel', body },
        nonce: now.getTime(),
        signature,
        expiresAfter: null,
        signer: key.address,
      };
    },

    approveAgent: (ref, terms) =>
      context.inTurn(ref, async () => {
        const { nonce, live } = required(terms);
        const now = context.now();
        await context.refusePaused(ref);
        const main = archKey(await context.signingKeys(ref));
        // Only keys made here: one the user approved on Arch's own site stays.
        const earlier = (await store.venueKeyAddresses(ref, REVOKED_KEYS)).filter((address) => live.includes(address));
        const privateKey = schnorr.utils.randomPrivateKey();
        try {
          const agentAddress = archAddressFromPrivateKey(privateKey);
          await context.storeTradingKey(ref, { kind: 'evm-key', privateKey }, agentAddress, 'pending');
          const actions: SignedVenueAction[] = [];
          for (const address of earlier) {
            actions.push(await revoke(ref, main, address, nonce + actions.length + 1, now));
          }
          actions.push(await approve(ref, main, agentAddress, nonce + actions.length + 1, now));
          return { agentAddress, pending: true, actions };
        } finally {
          wipe(privateKey);
        }
      }),

    // Allowed while paused: without its key, an open position could no longer be protected or closed.
    renewAgent: (ref, nonce) =>
      context.inTurn(ref, async () => {
        await context.paused(ref);
        const main = archKey(await context.signingKeys(ref));
        const { address } = await context.tradingKey(ref);
        return approve(ref, main, address, nonce + 1, context.now());
      }),

    withdraw: refused('withdrawals from Arch are transactions of the wallet'),
    classTransfer: refused('this venue keeps one balance'),
    deposit: refused('deposits to Arch are transfers to an address of the book'),
  };
}

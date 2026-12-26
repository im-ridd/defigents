import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import { ActionRefusedError, TransactionRefusedError } from '../../errors.ts';
import { wipe } from '../../keys/bytes.ts';
import { solanaAddressFromSeed } from '../../keys/derivation.ts';
import type { SigningKeys } from '../../keys/index.ts';
import { signSolanaMessage } from '../../signing/solana.ts';
import type { VenuePurpose, VenueRef } from '../../vault/key-store.ts';
import type { SignatureUsage, VenueContext } from '../context.ts';
import type { Packable } from '../hyperliquid/msgpack.ts';
import type { SignedVenueAction, TradingKey, VenueScheme } from '../types.ts';
import {
  canonicalImperialCancel,
  canonicalImperialOrder,
  imperialCancelSchema,
  imperialOrderSchema,
  judgedImperial,
} from './actions.ts';
import { DEFAULT_WINDOW_MS, MAX_WINDOW_MS } from './network.ts';
import { parseImperialCall, parseImperialDeposit } from './transactions.ts';

/** The wallet's own Solana key: its address is the account on Imperial. */
function mainKey(keys: SigningKeys): TradingKey {
  const key = keys.solana;
  if (!key) throw new ActionRefusedError('this wallet has no Solana key');
  return { privateKey: key.seed, address: key.address };
}

function expiryOf(expiresAfter: number | null, now: Date): number {
  if (expiresAfter === null) return now.getTime() + DEFAULT_WINDOW_MS;
  const ahead = expiresAfter - now.getTime();
  if (ahead <= 0 || ahead > MAX_WINDOW_MS) throw new ActionRefusedError('the action must expire within a minute');
  return expiresAfter;
}

function messageOf(transaction: string): Uint8Array {
  const message = Uint8Array.from(Buffer.from(transaction, 'base64'));
  if (message.length === 0) throw new TransactionRefusedError('the transaction is not base64');
  return message;
}

/**
 * The text Imperial signs a trading key in with. Only the trading key ever signs one: the wallet's own
 * sign-in would give a code good for thirty days, so the signer writes no text that could.
 */
export function signInText(wallet: string, tradingKey: string, nonce: number): string {
  return `imperial:delegate-connect:${wallet}:${tradingKey}:${String(nonce)}`;
}

/**
 * Imperial (ADR 0057). It takes no signed orders: who holds its sign-in code sends any. So the signer
 * judges and records every order as elsewhere, and what it signs then is the trading key's sign-in,
 * for the engine to use if it has no code. Money moves only with transactions of the wallet itself,
 * and only in and out of its own account.
 */
export function createImperialSigner(context: VenueContext): VenueScheme {
  const { store, settings } = context;

  const permit = async (
    ref: VenueRef,
    purpose: VenuePurpose,
    action: Readonly<Record<string, Packable>>,
    terms: { now: Date; expiresAfter: number; usage?: SignatureUsage },
  ): Promise<SignedVenueAction> => {
    const key = await context.tradingKey(ref);
    const wallet = mainKey(await context.signingKeys(ref)).address;
    const nonce = await store.nextNonce(ref, key.address, terms.now.getTime());
    await context.record(ref, purpose, terms.now, terms.usage);
    const text = new TextEncoder().encode(signInText(wallet, key.address, nonce));
    const signature = base58.encode(ed25519.sign(text, key.privateKey));
    return { action, nonce, signature, expiresAfter: terms.expiresAfter, signer: key.address };
  };

  /** Only the last key made here, or none: a key made elsewhere could sign in for the wallet. */
  const checkTradingKey = async (ref: VenueRef, address: string | null): Promise<void> => {
    if (address === null) return;
    const [own] = await store.venueKeyAddresses(ref, 1);
    if (address !== own) throw new TransactionRefusedError('only the trading key made here may be registered');
    await context.refusePaused(ref);
  };

  const refuseOtherNetworks = (): void => {
    if (settings.network !== 'mainnet') throw new ActionRefusedError('this venue is on the mainnet only');
  };

  return {
    order: (ref, { action, mandateId, expiresAfter }) =>
      context.inTurn(ref, async () => {
        const parsed = imperialOrderSchema.safeParse(action);
        if (!parsed.success) throw new ActionRefusedError('not an order action of Imperial');
        const now = context.now();
        const until = expiryOf(expiresAfter, now);
        let usage: SignatureUsage = {};
        for (const judged of judgedImperial(parsed.data)) usage = await context.allow(ref, mandateId, judged, now);
        const canonical = canonicalImperialOrder(parsed.data);
        return permit(ref, 'venue-order', canonical, { now, expiresAfter: until, usage });
      }),

    // Never paused, never in a mandate: a cancel only lowers the risk.
    async cancel(ref, { action, expiresAfter }) {
      const parsed = imperialCancelSchema.safeParse(action);
      if (!parsed.success) throw new ActionRefusedError('not a cancel action of Imperial');
      const now = context.now();
      const until = expiryOf(expiresAfter, now);
      await context.paused(ref);
      return permit(ref, 'venue-cancel', canonicalImperialCancel(parsed.data), { now, expiresAfter: until });
    },

    /** A new key, waiting: a transaction of the wallet registers it (`call`), then `confirmAgent`. */
    approveAgent: (ref) =>
      context.inTurn(ref, async () => {
        refuseOtherNetworks();
        await context.refusePaused(ref);
        mainKey(await context.signingKeys(ref));
        const seed = ed25519.utils.randomPrivateKey();
        try {
          const agentAddress = solanaAddressFromSeed(seed);
          await context.storeTradingKey(ref, { kind: 'solana-key', seed }, agentAddress, 'pending');
          return { agentAddress, pending: true, actions: [] };
        } finally {
          wipe(seed);
        }
      }),

    withdraw: () => Promise.reject(new ActionRefusedError('this venue pays out with a transaction of the wallet')),
    classTransfer: () => Promise.reject(new ActionRefusedError('this venue keeps one balance')),

    async deposit(ref, transaction) {
      refuseOtherNetworks();
      await context.refusePaused(ref);
      const main = mainKey(await context.signingKeys(ref));
      const message = messageOf(transaction);
      const amount = parseImperialDeposit(message, main.address);
      await context.record(ref, 'venue-deposit', context.now());
      const { signed, hash } = signSolanaMessage(message, main.privateKey);
      return { signed: Buffer.from(signed).toString('base64'), hash, amount: amount.toString() };
    },

    // USDC back to the wallet and a trading key taken away are signed while paused too.
    call: (ref, { kind, transaction }) =>
      context.inTurn(ref, async () => {
        refuseOtherNetworks();
        await context.paused(ref);
        const main = mainKey(await context.signingKeys(ref));
        const message = messageOf(transaction);
        const step = parseImperialCall(message, main.address);
        if (step.kind !== kind) throw new TransactionRefusedError('the transaction does something else than asked');
        if (step.kind === 'trading-key') await checkTradingKey(ref, step.address);
        await context.record(ref, kind === 'withdraw' ? 'venue-withdraw' : 'venue-agent', context.now());
        const { signed, hash } = signSolanaMessage(message, main.privateKey);
        const amount = step.kind === 'withdraw' ? step.amount.toString() : '0';
        return { signed: Buffer.from(signed).toString('base64'), hash, amount };
      }),
  };
}

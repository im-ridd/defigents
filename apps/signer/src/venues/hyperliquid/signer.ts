import { secp256k1 } from '@noble/curves/secp256k1';
import { ActionRefusedError, TransactionRefusedError } from '../../errors.ts';
import { wipe } from '../../keys/bytes.ts';
import { evmAddressFromPrivateKey } from '../../keys/derivation.ts';
import type { SigningKeys } from '../../keys/index.ts';
import { parseEvmTransaction, ROLLUP_CEILING, signEvmTransaction } from '../../signing/evm.ts';
import type { VenuePurpose, VenueRef } from '../../vault/key-store.ts';
import { checkExpiry, positiveAmount, type Judged, type SignatureUsage, type VenueContext } from '../context.ts';
import type { SignedVenueAction, VenueScheme } from '../types.ts';
import {
  canonicalCancelAction,
  canonicalOrderAction,
  cancelActionSchema,
  orderActionSchema,
  orderLines,
  type OrderAction,
} from './actions.ts';
import type { Packable } from './msgpack.ts';
import { AGENT_NAME, hexChainId, HYPERLIQUID_NETWORKS, MIN_DEPOSIT } from './network.ts';
import { l1Digest, signDigest, userSignedDigest } from './signing.ts';

function mainKey(keys: SigningKeys): { privateKey: Uint8Array; address: string } {
  const key = keys.evm;
  if (!key) throw new ActionRefusedError('this wallet has no EVM key');
  return { privateKey: key.privateKey, address: key.address.toLowerCase() };
}

function judgedOf(action: OrderAction): Judged {
  switch (action.type) {
    case 'order':
      return { kind: 'orders', lines: orderLines(action) };
    case 'trailingStop':
      // Only ever reduces: no line that opens.
      return { kind: 'orders', lines: [] };
    case 'updateLeverage':
      return { kind: 'leverage', market: String(action.asset), leverage: action.leverage, cross: action.isCross };
  }
}

/** Hyperliquid (Agents 3-4): L1 actions by the trading key, user-signed ones by the wallet's own. */
export function createHyperliquidSigner(context: VenueContext): VenueScheme {
  const { store, settings } = context;
  const constants = HYPERLIQUID_NETWORKS[settings.network];

  /** Signs an L1 action with the trading key, after recording it. */
  const signL1 = async (
    ref: VenueRef,
    purpose: VenuePurpose,
    action: Packable,
    expiresAfter: number | null,
    now: Date,
    usage?: SignatureUsage,
  ): Promise<SignedVenueAction> => {
    const key = await context.tradingKey(ref);
    const nonce = await store.nextNonce(ref, key.address, now.getTime());
    await context.record(ref, purpose, now, usage);
    const signature = signDigest(l1Digest(action, nonce, expiresAfter, ref.network), key.privateKey);
    return { action, nonce, signature, expiresAfter, signer: key.address };
  };

  /** Signs a user-signed action (withdrawal, transfer, agent approval) with the wallet's own key. */
  const signUser = async (
    ref: VenueRef,
    build: (nonce: number) => { action: Packable; digest: Uint8Array },
    purpose: VenuePurpose,
    now: Date,
  ): Promise<SignedVenueAction> => {
    const key = mainKey(await context.signingKeys(ref));
    const nonce = await store.nextNonce(ref, key.address, now.getTime());
    const { action, digest } = build(nonce);
    await context.record(ref, purpose, now);
    return { action, nonce, signature: signDigest(digest, key.privateKey), expiresAfter: null, signer: key.address };
  };

  return {
    order: (ref, terms) =>
      context.inTurn(ref, async () => {
        const parsed = orderActionSchema.safeParse(terms.action);
        if (!parsed.success) throw new ActionRefusedError('not an order action of Hyperliquid');
        const now = context.now();
        checkExpiry(terms.expiresAfter, now);
        const usage = await context.allow(ref, terms.mandateId, judgedOf(parsed.data), now);
        return signL1(ref, 'venue-order', canonicalOrderAction(parsed.data), terms.expiresAfter, now, usage);
      }),

    // Never paused, never in a mandate: a cancel only lowers the risk.
    async cancel(ref, terms) {
      const parsed = cancelActionSchema.safeParse(terms.action);
      if (!parsed.success) throw new ActionRefusedError('not a cancel action of Hyperliquid');
      const now = context.now();
      checkExpiry(terms.expiresAfter, now);
      await context.paused(ref);
      return signL1(ref, 'venue-cancel', canonicalCancelAction(parsed.data, now), terms.expiresAfter, now);
    },

    approveAgent: (ref) =>
      context.inTurn(ref, async () => {
        const now = context.now();
        await context.refusePaused(ref);
        // The wallet's own key signs the approval: without one, no trading key is made at all.
        mainKey(await context.signingKeys(ref));
        const privateKey = secp256k1.utils.randomPrivateKey();
        try {
          const agentAddress = evmAddressFromPrivateKey(privateKey).toLowerCase();
          await context.storeTradingKey(ref, { kind: 'evm-key', privateKey }, agentAddress, 'active');
          const signed = await signUser(
            ref,
            (nonce) => ({
              action: {
                type: 'approveAgent',
                signatureChainId: hexChainId(constants.signatureChainId),
                hyperliquidChain: constants.chain,
                agentAddress,
                agentName: AGENT_NAME,
                nonce,
              },
              digest: userSignedDigest('approveAgent', constants.signatureChainId, {
                hyperliquidChain: constants.chain,
                agentAddress,
                agentName: AGENT_NAME,
                nonce: BigInt(nonce),
              }),
            }),
            'venue-agent',
            now,
          );
          return { agentAddress, pending: false, actions: [signed] };
        } finally {
          wipe(privateKey);
        }
      }),

    // Allowed while paused: the funds can only come back to the wallet itself.
    async withdraw(ref, text) {
      const amount = positiveAmount(text);
      const now = context.now();
      await context.paused(ref);
      const destination = mainKey(await context.signingKeys(ref)).address;
      return signUser(
        ref,
        (nonce) => ({
          action: {
            type: 'withdraw3',
            signatureChainId: hexChainId(constants.signatureChainId),
            hyperliquidChain: constants.chain,
            destination,
            amount,
            time: nonce,
          },
          digest: userSignedDigest('withdraw3', constants.signatureChainId, {
            hyperliquidChain: constants.chain,
            destination,
            amount,
            time: BigInt(nonce),
          }),
        }),
        'venue-withdraw',
        now,
      );
    },

    // Allowed while paused: nothing leaves the account, and margin on the perp side only lowers the risk.
    async classTransfer(ref, text, toPerp) {
      const amount = positiveAmount(text);
      const now = context.now();
      await context.paused(ref);
      return signUser(
        ref,
        (nonce) => ({
          action: {
            type: 'usdClassTransfer',
            signatureChainId: hexChainId(constants.signatureChainId),
            hyperliquidChain: constants.chain,
            amount,
            toPerp,
            nonce,
          },
          digest: userSignedDigest('usdClassTransfer', constants.signatureChainId, {
            hyperliquidChain: constants.chain,
            amount,
            toPerp,
            nonce: BigInt(nonce),
          }),
        }),
        'venue-transfer',
        now,
      );
    },

    async deposit(ref, transaction) {
      await context.refusePaused(ref);
      const key = mainKey(await context.signingKeys(ref));
      if (!/^0x(?:[0-9a-f]{2})+$/iu.test(transaction)) throw new TransactionRefusedError('the transaction is not hex');
      const { deposit } = constants;
      const parsed = parseEvmTransaction(
        Uint8Array.from(Buffer.from(transaction.slice(2), 'hex')),
        new Map([[deposit.chainId, ROLLUP_CEILING]]),
      );
      const { transfer } = parsed;
      if (transfer.token !== deposit.usdc || transfer.recipient !== deposit.bridge) {
        throw new TransactionRefusedError('a deposit sends USDC to the bridge of the venue, nothing else');
      }
      if (transfer.amount < MIN_DEPOSIT) throw new TransactionRefusedError('the bridge loses deposits under 5 USDC');
      await context.record(ref, 'venue-deposit', context.now());
      const { signed, hash } = signEvmTransaction(parsed, key.privateKey);
      return { signed: `0x${Buffer.from(signed).toString('hex')}`, hash, amount: transfer.amount.toString() };
    },
  };
}

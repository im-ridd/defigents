import { secp256k1 } from '@noble/curves/secp256k1';
import {
  ActionRefusedError,
  MandateRefusedError,
  PlatformLimitError,
  TransactionRefusedError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import { evmAddressFromPrivateKey } from '../keys/derivation.ts';
import type { SigningKeys } from '../keys/index.ts';
import { wipe } from '../keys/bytes.ts';
import { parseEvmTransaction, ROLLUP_CEILING, signEvmTransaction } from '../signing/evm.ts';
import type { KeyStore, SignatureRecord, VenuePurpose, VenueRef, WalletRef } from '../vault/key-store.ts';
import { createKeyedQueue, type KeyedQueue } from '../vault/serial.ts';
import { parseUnits, wireDecimal } from './decimal.ts';
import {
  canonicalCancelAction,
  canonicalOrderAction,
  orderLines,
  type CancelAction,
  type OrderAction,
} from './hyperliquid/actions.ts';
import type { Packable } from './hyperliquid/msgpack.ts';
import { AGENT_NAME, hexChainId, HYPERLIQUID, HYPERLIQUID_NETWORKS, MIN_DEPOSIT } from './hyperliquid/network.ts';
import {
  l1Digest,
  signDigest,
  userSignedDigest,
  type HyperliquidNetwork,
  type HyperliquidSignature,
} from './hyperliquid/signing.ts';
import { leverageVerdict, orderVerdict, type PlatformCaps, type Verdict } from './policy.ts';

/**
 * Signing on venues (ADR 0042, Agents 3-4): Hyperliquid for now. The signer receives the action as
 * data, checks it against the purpose, the pause, the mandate and the platform's caps, writes it
 * again, picks the nonce, records the signature and only then signs. It never reaches the venue.
 */

export interface VenueRequest extends WalletRef {
  venue: string;
  network: HyperliquidNetwork;
}

export interface OrderRequest extends VenueRequest {
  /** The mandate that covers the orders opening risk; null when every order only reduces. */
  mandateId: string | null;
  action: OrderAction;
  /** Milliseconds: the venue refuses the action after it (null: no expiry). */
  expiresAfter: number | null;
}

export interface CancelRequest extends VenueRequest {
  action: CancelAction;
  expiresAfter: number | null;
}

export interface WithdrawRequest extends VenueRequest {
  /** USDC, as a decimal string. */
  amount: string;
}

/** USDC between the spot and the perp balances of the same account. */
export interface ClassTransferRequest extends VenueRequest {
  /** USDC, as a decimal string. */
  amount: string;
  toPerp: boolean;
}

export interface DepositRequest extends VenueRequest {
  /** `0x02…` unsigned EIP-1559 transaction on Arbitrum, hex. */
  transaction: string;
}

/** A signed action, ready to be posted to the venue as `{ action, nonce, signature, expiresAfter }`. */
export interface SignedVenueAction {
  action: Packable;
  nonce: number;
  signature: HyperliquidSignature;
  expiresAfter: number | null;
  /** The address that signed: the trading key, or the wallet itself. */
  signer: string;
}

export interface SignedDeposit {
  signed: string;
  hash: string;
  amount: string;
}

export interface TradingKey {
  address: string;
  privateKey: Uint8Array;
}

export interface VenueSettings {
  /** The only network this signer signs for: mainnet in production, testnet in development. */
  network: HyperliquidNetwork;
  caps: PlatformCaps;
}

export interface VenueDeps {
  store: KeyStore;
  settings: VenueSettings;
  now(): Date;
  /** One queue per wallet shared with swaps, so the caps count every signature in turn. */
  perWallet?: KeyedQueue;
  signingKeys(ref: WalletRef): Promise<SigningKeys>;
  /** The active trading key, opened and kept in memory until the signer locks. */
  tradingKey(ref: VenueRef): Promise<TradingKey>;
  /** Seals and stores a new trading key, replacing the active one. */
  storeTradingKey(ref: VenueRef, privateKey: Uint8Array, address: string): Promise<void>;
}

export interface VenueSigner {
  order(request: OrderRequest): Promise<SignedVenueAction>;
  cancel(request: CancelRequest): Promise<SignedVenueAction>;
  /** Makes a new trading key and signs its approval with the wallet's own key. */
  approveAgent(request: VenueRequest): Promise<SignedVenueAction & { agentAddress: string }>;
  /** The active trading key's address (null: none yet). An address is public: read while locked too. */
  tradingAddress(request: VenueRequest): Promise<{ address: string | null }>;
  withdraw(request: WithdrawRequest): Promise<SignedVenueAction>;
  /** Moves USDC between spot and perp: the funds stay in the wallet's own account. */
  classTransfer(request: ClassTransferRequest): Promise<SignedVenueAction>;
  deposit(request: DepositRequest): Promise<SignedDeposit>;
}

const DAY_MS = 86_400_000;

function venueRefOf(request: VenueRequest, settings: VenueSettings): VenueRef {
  if (request.venue !== HYPERLIQUID) throw new ActionRefusedError('this venue is not supported');
  if (request.network !== settings.network) {
    throw new ActionRefusedError(`this signer signs only for the ${settings.network} of the venue`);
  }
  return { tenantId: request.tenantId, walletId: request.walletId, venue: request.venue, network: request.network };
}

function checkExpiry(expiresAfter: number | null, now: Date): void {
  if (expiresAfter === null) return;
  const ahead = expiresAfter - now.getTime();
  if (ahead <= 0 || ahead > DAY_MS) throw new ActionRefusedError('the action must expire within a day');
}

function enforce(verdict: Verdict): asserts verdict is Extract<Verdict, { kind: 'allowed' }> {
  switch (verdict.kind) {
    case 'allowed':
      return;
    case 'paused':
      throw new WalletPausedError('this wallet is paused: only cancels and reduce-only orders are signed');
    case 'mandate':
      throw new MandateRefusedError(`outside the mandate: ${verdict.reasons.join(', ')}`);
    case 'limit':
      throw new PlatformLimitError(`over a limit of the platform: ${verdict.reasons.join(', ')}`);
  }
}

/** A positive USDC amount as the venue writes it; refused otherwise. */
function positiveAmount(text: string): string {
  const amount = wireDecimal(text);
  if (amount === undefined || (parseUnits(amount) ?? 0n) === 0n) {
    throw new ActionRefusedError('the amount is not a positive decimal');
  }
  return amount;
}

function mainKey(keys: SigningKeys): { privateKey: Uint8Array; address: string } {
  const key = keys.evm;
  if (!key) throw new ActionRefusedError('this wallet has no EVM key');
  return { privateKey: key.privateKey, address: key.address.toLowerCase() };
}

export function createVenueSigner(deps: VenueDeps): VenueSigner {
  const { store, settings } = deps;
  const perWallet = deps.perWallet ?? createKeyedQueue();
  const constants = HYPERLIQUID_NETWORKS[settings.network];

  /** Paused or not; a wallet that is gone or not active yet signs nothing at all. */
  const pausedState = async (ref: WalletRef): Promise<boolean> => {
    const context = await store.signingContext(ref, 'eip155');
    if (context.wallet === 'unavailable') throw new WalletNotFoundError('no active managed wallet here');
    return context.wallet === 'paused';
  };

  const record = (
    ref: VenueRef,
    purpose: VenuePurpose,
    at: Date,
    usage: Partial<Pick<SignatureRecord, 'mandateId' | 'opening' | 'notional'>> = {},
  ): Promise<void> =>
    store.recordSignature({
      ref,
      purpose,
      at,
      mandateId: usage.mandateId ?? null,
      opening: usage.opening ?? 0,
      notional: usage.notional ?? 0n,
      amount: 0n,
    });

  /** Signs an L1 action with the trading key, after recording it. */
  const signL1 = async (
    ref: VenueRef,
    purpose: VenuePurpose,
    action: Packable,
    expiresAfter: number | null,
    now: Date,
    usage?: Partial<SignatureRecord>,
  ): Promise<SignedVenueAction> => {
    const key = await deps.tradingKey(ref);
    const nonce = await store.nextNonce(ref, key.address, now.getTime());
    await record(ref, purpose, now, usage);
    const signature = signDigest(l1Digest(action, nonce, expiresAfter, ref.network), key.privateKey);
    return { action, nonce, signature, expiresAfter, signer: key.address };
  };

  const verdictOf = async (ref: VenueRef, request: OrderRequest, paused: boolean, now: Date): Promise<Verdict> => {
    const stored = request.mandateId === null ? undefined : await store.readMandate(request.mandateId);
    if (stored !== undefined && stored.kind !== 'orders') return { kind: 'mandate', reasons: ['kind'] };
    const mandate = stored;
    const { action } = request;
    if (action.type === 'updateLeverage') {
      const change = { market: String(action.asset), leverage: action.leverage, cross: action.isCross };
      return leverageVerdict(change, { scope: ref, mandate, paused, now });
    }
    const lines = orderLines(action);
    const signed = await store.signedSoFar(ref, request.mandateId, now);
    return orderVerdict(lines, { scope: ref, mandate, signed, caps: settings.caps, paused, now });
  };

  /** Signs a user-signed action (withdrawal, transfer, agent approval) with the wallet's own key. */
  const signUser = async (
    ref: VenueRef,
    build: (nonce: number) => { action: Packable; digest: Uint8Array },
    purpose: VenuePurpose,
    now: Date,
  ): Promise<SignedVenueAction> => {
    const key = mainKey(await deps.signingKeys(ref));
    const nonce = await store.nextNonce(ref, key.address, now.getTime());
    const { action, digest } = build(nonce);
    await record(ref, purpose, now);
    return { action, nonce, signature: signDigest(digest, key.privateKey), expiresAfter: null, signer: key.address };
  };

  return {
    async order(request) {
      const ref = venueRefOf(request, settings);
      return perWallet(`${ref.tenantId}:${ref.walletId}`, async () => {
        const now = deps.now();
        checkExpiry(request.expiresAfter, now);
        const paused = await pausedState(ref);
        const verdict = await verdictOf(ref, request, paused, now);
        enforce(verdict);
        const action = canonicalOrderAction(request.action);
        const { opening, notional } = verdict;
        const usage = opening > 0 ? { mandateId: request.mandateId, opening, notional } : {};
        return signL1(ref, 'venue-order', action, request.expiresAfter, now, usage);
      });
    },

    // Never paused, never in a mandate: a cancel only lowers the risk.
    async cancel(request) {
      const ref = venueRefOf(request, settings);
      const now = deps.now();
      checkExpiry(request.expiresAfter, now);
      await pausedState(ref);
      return signL1(ref, 'venue-cancel', canonicalCancelAction(request.action, now), request.expiresAfter, now);
    },

    async approveAgent(request) {
      const ref = venueRefOf(request, settings);
      return perWallet(`${ref.tenantId}:${ref.walletId}`, async () => {
        const now = deps.now();
        if (await pausedState(ref)) throw new WalletPausedError('this wallet is paused');
        // The wallet's own key signs the approval: without one, no trading key is made at all.
        mainKey(await deps.signingKeys(ref));
        const privateKey = secp256k1.utils.randomPrivateKey();
        try {
          const agentAddress = evmAddressFromPrivateKey(privateKey).toLowerCase();
          await deps.storeTradingKey(ref, privateKey, agentAddress);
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
          return { ...signed, agentAddress };
        } finally {
          wipe(privateKey);
        }
      });
    },

    async tradingAddress(request) {
      const stored = await deps.store.readVenueKey(venueRefOf(request, settings));
      return { address: stored?.address ?? null };
    },

    // Allowed while paused: the funds can only come back to the wallet itself.
    async withdraw(request) {
      const ref = venueRefOf(request, settings);
      const amount = positiveAmount(request.amount);
      const now = deps.now();
      await pausedState(ref);
      const destination = mainKey(await deps.signingKeys(ref)).address;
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
    async classTransfer(request) {
      const ref = venueRefOf(request, settings);
      const amount = positiveAmount(request.amount);
      const now = deps.now();
      await pausedState(ref);
      const { toPerp } = request;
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

    async deposit(request) {
      const ref = venueRefOf(request, settings);
      if (await pausedState(ref)) throw new WalletPausedError('this wallet is paused');
      const key = mainKey(await deps.signingKeys(ref));
      if (!/^0x(?:[0-9a-f]{2})+$/iu.test(request.transaction)) {
        throw new TransactionRefusedError('the transaction is not hex');
      }
      const { deposit } = constants;
      const parsed = parseEvmTransaction(
        Uint8Array.from(Buffer.from(request.transaction.slice(2), 'hex')),
        new Map([[deposit.chainId, ROLLUP_CEILING]]),
      );
      const { transfer } = parsed;
      if (transfer.token !== deposit.usdc || transfer.recipient !== deposit.bridge) {
        throw new TransactionRefusedError('a deposit sends USDC to the bridge of the venue, nothing else');
      }
      if (transfer.amount < MIN_DEPOSIT) throw new TransactionRefusedError('the bridge loses deposits under 5 USDC');
      await record(ref, 'venue-deposit', deps.now());
      const { signed, hash } = signEvmTransaction(parsed, key.privateKey);
      return { signed: `0x${Buffer.from(signed).toString('hex')}`, hash, amount: transfer.amount.toString() };
    },
  };
}

import { createHash } from 'node:crypto';
import {
  DepositsNotReadyError,
  DepositsPausedError,
  PhraseExistsError,
  PlatformLimitError,
  SignerLockedError,
  TicketExistsError,
  TicketNotFoundError,
  TicketRefusedError,
  TransactionRefusedError,
} from '../errors.ts';
import type { ConfirmationAnswer, SigningKeys } from '../keys/index.ts';
import { MAX_TRANSFER_GAS, nonceOf } from '../signing/evm.ts';
import {
  prepareEvmTransfer,
  prepareSolanaAccountOpening,
  prepareSolanaEmptying,
  prepareSolanaTransfer,
  type PreparedTransfer,
} from '../signing/transfer.ts';
import { evmAssetOf, evmChainOf, SOLANA_CHAIN } from '../swaps/assets.ts';
import { decodeEvmApproval, NATIVE_TOKEN } from '../swaps/evm-routers.ts';
import { assetValue, swapValue } from '../swaps/policy.ts';
import { prepareEvmSwap, prepareSolanaSwap, readEvmCall, signEvmCall, type PreparedSwap } from '../swaps/prepare.ts';
import type { KeyStore } from '../vault/key-store.ts';
import { formatUnits } from '../venues/decimal.ts';
import type { KeyedQueue } from '../vault/serial.ts';
import { GAS_KEY_INDEX, type KeyFamily, type NewPhrase, type PhraseKeeper } from './phrase.ts';
import {
  accountRefusals,
  approvalRefusals,
  capRefusals,
  deliveryRefusals,
  feeRefusals,
  fundRefusals,
  gasRefusals,
  MAX_ACCOUNT_RENT,
  nativeAssetOf,
  refundRefusals,
  repayRefusals,
  swapRefusals,
  sweepRefusals,
  termsRefusals,
  TICKET_CAPS,
  type Moved,
  type TicketCaps,
} from './rules.ts';
import type { Ticket, TicketPurpose, TicketSignature, TicketTerms } from './tickets.ts';

/**
 * Deposit addresses of ours and what is signed from them (ADR 0063, plan S-3b). The caller builds each transaction;
 * the signer reads it on its own, holds it against the ticket, writes the signature down and only then gives it.
 * It knows nothing of the chain: whether a deposit arrived, or a swap went through, is for the caller to see.
 */

export interface TicketTransaction {
  ticketId: string;
  /** `0x02…` unsigned EIP-1559 transaction (hex), or a Solana message (base64). */
  transaction: string;
}

export interface SignedStep {
  /** Hex (`0x…`) for EVM, base64 for Solana: the bytes to broadcast. */
  signed: string;
  hash: string;
}

export interface DepositsStatus {
  phrase: 'none' | 'unconfirmed' | 'confirmed';
  paused: boolean;
  /** Where to send ETH and SOL for gas; null until the phrase is confirmed, and while the signer is locked. */
  gasWallet: { evm: string; solana: string } | null;
  /** Dollars, as decimals: the caps, and what counts against them now. */
  limits: {
    perSwap: string;
    perDay: string;
    gasPerDay: string;
    fundPerDay: string;
    swappedToday: string;
    gasToday: string;
    fundedToday: string;
  };
}

export interface DepositSigner {
  status(): Promise<DepositsStatus>;
  createPhrase(): Promise<NewPhrase>;
  confirmPhrase(answers: readonly ConfirmationAnswer[]): Promise<boolean>;
  /** Nothing new is opened or swapped; what was sent can still go back. */
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** A new address for these terms. The same terms again give the same address. */
  open(terms: TicketTerms): Promise<{ address: string }>;
  swap(request: TicketTransaction): Promise<SignedStep>;
  approve(request: TicketTransaction): Promise<SignedStep>;
  /** The second step of a swap on Solana, to who receives. */
  deliver(request: TicketTransaction): Promise<SignedStep>;
  refund(request: TicketTransaction): Promise<SignedStep>;
  fee(request: TicketTransaction): Promise<SignedStep>;
  /** The gas we put forward, back to the gas wallet in the coin of the deposit. */
  repay(request: TicketTransaction): Promise<SignedStep>;
  /** From the gas wallet to the ticket's address. */
  gas(request: TicketTransaction): Promise<SignedStep>;
  /** The deposit itself, when what is sold are the tokens of the gas wallet. */
  fund(request: TicketTransaction): Promise<SignedStep>;
  /** From the gas wallet, the token account where the deposit will arrive (Solana). */
  account(request: TicketTransaction): Promise<SignedStep>;
  /** What was left on the ticket's address, back to the gas wallet: on Solana with the accounts that are empty. */
  sweep(request: TicketTransaction): Promise<SignedStep>;
}

export interface DepositDeps {
  store: Pick<KeyStore, 'latestPrices' | 'tickets'>;
  phrase: PhraseKeeper;
  now(): Date;
  queue: KeyedQueue;
  caps?: TicketCaps;
}

const DAY_MS = 24 * 3_600_000;
/** One queue for everything here: the caps are of the platform, and not of a ticket. */
const QUEUE = 'swap-deposits';

const familyOf = (chain: string): KeyFamily => (chain === SOLANA_CHAIN ? 'solana' : 'evm');

function chainIdOf(ticket: Ticket): bigint {
  return evmChainOf(ticket.chain) ?? refused(['chain']);
}

function refused(reasons: readonly string[]): never {
  throw new TicketRefusedError(`outside the ticket: ${reasons.join(', ')}`);
}

function allow(reasons: readonly string[]): void {
  if (reasons.length > 0) refused(reasons);
}

function within(reasons: readonly string[]): void {
  if (reasons.length > 0) throw new PlatformLimitError(`over a limit of the platform: ${reasons.join(', ')}`);
}

function evmKey({ evm }: SigningKeys): NonNullable<SigningKeys['evm']> {
  return evm ?? refused(['chain']);
}

function solanaKey({ solana }: SigningKeys): NonNullable<SigningKeys['solana']> {
  return solana ?? refused(['chain']);
}

/** The terms of a ticket, alone and comparable. */
const termsOf = (t: TicketTerms): string =>
  [
    t.tenantId,
    t.chain,
    t.sellAsset,
    t.buyAsset,
    t.sellAmount,
    t.minBuy,
    t.recipient,
    t.refundTo,
    t.feeBps,
    t.feeTo,
    t.repayBps,
    t.expiresAt.toISOString(),
  ].join(' ');

/** EVM addresses in lower case, as transactions are read. */
function normalised(terms: TicketTerms): TicketTerms {
  if (familyOf(terms.chain) === 'solana') return terms;
  const { recipient, refundTo, feeTo } = terms;
  return {
    ...terms,
    recipient: recipient.toLowerCase(),
    refundTo: refundTo.toLowerCase(),
    feeTo: feeTo?.toLowerCase() ?? null,
  };
}

function prepareSwap(ticket: Ticket, transaction: string, keys: SigningKeys): PreparedSwap {
  if (familyOf(ticket.chain) === 'evm') {
    return prepareEvmSwap(transaction, chainIdOf(ticket), ticket.recipient, evmKey(keys));
  }
  // It stays on the address, where the message can prove that it arrived, and is delivered in a second step.
  const { sellAsset, buyAsset } = ticket;
  return prepareSolanaSwap(transaction, { sellAsset, buyAsset, proven: true }, solanaKey(keys)) ?? refused(['pair']);
}

function prepareTransfer(
  ticket: Ticket,
  transaction: string,
  destination: string,
  keys: SigningKeys,
): PreparedTransfer {
  return familyOf(ticket.chain) === 'solana'
    ? prepareSolanaTransfer({ transaction, destination }, keys)
    : prepareEvmTransfer({ transaction, destination, chainId: Number(chainIdOf(ticket)) }, keys);
}

/** The last transaction of an address on Solana takes its SOL and closes its empty accounts together. */
function prepareEmptying(
  ticket: Ticket,
  transaction: string,
  destination: string,
  keys: SigningKeys,
): PreparedTransfer & { closed?: number } {
  return familyOf(ticket.chain) === 'solana'
    ? prepareSolanaEmptying({ transaction, destination }, keys)
    : prepareTransfer(ticket, transaction, destination, keys);
}

function movedAsset({ chain }: Ticket, token: string | null): string | undefined {
  if (token === null) return nativeAssetOf(chain);
  const chainId = evmChainOf(chain);
  return chainId === undefined ? `${chain}/token:${token}` : evmAssetOf(chainId, token);
}

/** What excludes another signature like this one: its nonce, or on Solana only being the same bytes. */
const slotOf = (nonce: bigint | undefined, transaction: string): string =>
  nonce?.toString() ?? createHash('sha256').update(transaction).digest('hex');

/** A signature, and what is written down of it. */
type Step = SignedStep & Pick<TicketSignature, 'amount' | 'slot'>;

export function createDepositSigner(deps: DepositDeps): DepositSigner {
  const { phrase } = deps;
  const now = (): Date => deps.now();
  const { tickets } = deps.store;
  const caps = deps.caps ?? TICKET_CAPS;
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => deps.queue(QUEUE, task);

  const requireReady = async (): Promise<void> => {
    const stored = await tickets.readPhrase();
    if (!stored?.confirmedAt) throw new DepositsNotReadyError('the phrase of the deposit addresses is not confirmed');
    if (stored.pausedAt) throw new DepositsPausedError('swaps through our own addresses are paused');
  };

  const ticketOf = async (id: string): Promise<Ticket> => {
    const ticket = await tickets.readTicket(id);
    if (!ticket) throw new TicketNotFoundError('no such ticket');
    return ticket;
  };

  /** Runs with the key of a ticket's address, which must be the one that was shown. */
  const withTicketKey = <T>(ticket: Ticket, use: (keys: SigningKeys) => T): Promise<T> => {
    const family = familyOf(ticket.chain);
    return phrase.withAccount(family, ticket.keyIndex, (keys) => {
      if (keys[family]?.address !== ticket.depositAddress) {
        throw new TicketRefusedError('the address of the ticket is not of this phrase');
      }
      return use(keys);
    });
  };

  const record = async (ticket: Ticket, purpose: TicketPurpose, step: Step, gasValue = 0n): Promise<SignedStep> => {
    const { signed, hash, amount, slot } = step;
    await tickets.recordSignature({ ticketId: ticket.id, purpose, amount, gasValue, slot, hash, at: now() });
    return { signed, hash };
  };

  const signedToday = () => tickets.signedSince(new Date(now().getTime() - DAY_MS));

  /** Signs a transfer to where the ticket says, once `refusals` finds nothing against it. */
  const transfer = async (
    request: TicketTransaction,
    purpose: 'deliver' | 'refund' | 'fee' | 'repay' | 'sweep',
    destinationOf: (ticket: Ticket) => string | null,
    refusals: (ticket: Ticket, moved: Moved, signed: readonly TicketSignature[], now: Date) => string[],
  ): Promise<SignedStep> => {
    const ticket = await ticketOf(request.ticketId);
    const destination = destinationOf(ticket) ?? refused(['no-fee']);
    const signed = await tickets.signaturesOf(ticket.id);
    // Of a deposit in SOL what goes back is all there is, and of a token the gas that was left.
    const empties = purpose === 'sweep' || (purpose === 'refund' && ticket.sellAsset === nativeAssetOf(ticket.chain));
    const prepare = empties ? prepareEmptying : prepareTransfer;
    const step = await withTicketKey(ticket, (keys): Step => {
      const prepared: PreparedTransfer & { closed?: number } = prepare(ticket, request.transaction, destination, keys);
      const { amount, closed = 0 } = prepared;
      const slot = slotOf(prepared.nonce, request.transaction);
      allow(refusals(ticket, { asset: movedAsset(ticket, prepared.token), amount, slot, closed }, signed, now()));
      return { ...prepared.sign(), amount, slot };
    });
    return record(ticket, purpose, step);
  };

  const gasWallet = async (): Promise<DepositsStatus['gasWallet']> => {
    try {
      return {
        evm: await phrase.withAccount('evm', GAS_KEY_INDEX, (keys) => evmKey(keys).address),
        solana: await phrase.withAccount('solana', GAS_KEY_INDEX, (keys) => solanaKey(keys).address),
      };
    } catch (error) {
      if (error instanceof SignerLockedError) return null;
      throw error;
    }
  };

  /** To the gas wallet of the phrase itself: nobody tells the signer where that is. */
  const toGasWallet = async (
    request: TicketTransaction,
    purpose: 'repay' | 'sweep',
    refusals: Parameters<typeof transfer>[3],
  ): Promise<SignedStep> => {
    await requireReady();
    const wallet = await gasWallet();
    if (wallet === null) throw new SignerLockedError('the signer is locked');
    return transfer(request, purpose, ({ chain }) => wallet[familyOf(chain)], refusals);
  };

  const limits = async (): Promise<DepositsStatus['limits']> => {
    const { swapped, gas: spent, funded } = await signedToday();
    return {
      perSwap: formatUnits(caps.perSwap),
      perDay: formatUnits(caps.perDay),
      gasPerDay: formatUnits(caps.gasPerDay),
      fundPerDay: formatUnits(caps.fundPerDay),
      swappedToday: formatUnits(swapped),
      gasToday: formatUnits(spent),
      fundedToday: formatUnits(funded),
    };
  };

  const open = async (asked: TicketTerms): Promise<{ address: string }> => {
    const terms = normalised(asked);
    const known = await tickets.readTicket(terms.id);
    if (known) {
      if (termsOf(known) !== termsOf(terms)) throw new TicketExistsError('this ticket was opened with other terms');
      return { address: known.depositAddress };
    }
    await requireReady();
    const at = now();
    allow(termsRefusals(terms, at));
    const { chain, sellAsset, buyAsset, sellAmount: amountIn, minBuy: minOut } = terms;
    const prices = await deps.store.latestPrices([sellAsset, buyAsset]);
    const value = swapValue({ chain, sellAsset, buyAsset, amountIn, minOut }, prices, at);
    within(capRefusals(value, (await signedToday()).swapped, caps));
    const keyIndex = await tickets.nextKeyIndex();
    const family = familyOf(chain);
    const address = await phrase.withAccount(family, keyIndex, (keys) => keys[family]?.address ?? refused(['chain']));
    await tickets.insertTicket({ ...terms, keyIndex, depositAddress: address, value: value ?? 0n });
    return { address };
  };

  const swap = async (request: TicketTransaction): Promise<SignedStep> => {
    await requireReady();
    const ticket = await ticketOf(request.ticketId);
    const signed = await tickets.signaturesOf(ticket.id);
    // A swap signed again, at a new price, is still one swap.
    if (!signed.some(({ purpose }) => purpose === 'swap')) {
      within(capRefusals(ticket.value, (await signedToday()).swapped, caps));
    }
    const step = await withTicketKey(ticket, (keys): Step => {
      const prepared = prepareSwap(ticket, request.transaction, keys);
      allow(swapRefusals(ticket, prepared.facts, now()));
      const slot = slotOf(prepared.nonce, request.transaction);
      return { ...prepared.sign(), amount: prepared.facts.amountIn, slot };
    });
    return record(ticket, 'swap', step);
  };

  const approve = async (request: TicketTransaction): Promise<SignedStep> => {
    const ticket = await ticketOf(request.ticketId);
    const chainId = chainIdOf(ticket);
    const parsed = readEvmCall(request.transaction, chainId, MAX_TRANSFER_GAS);
    const { token, amount } = decodeEvmApproval(parsed.call);
    if (token === NATIVE_TOKEN) throw new TransactionRefusedError('only a token can be approved');
    if (amount > 0n) await requireReady();
    allow(approvalRefusals(ticket, evmAssetOf(chainId, token), amount, now()));
    const done = await withTicketKey(ticket, (keys) => signEvmCall(parsed, evmKey(keys)));
    return record(ticket, 'approve', { ...done, amount, slot: nonceOf(parsed).toString() });
  };

  /** What leaves the gas wallet is worth, in the network's own coin: refused over the limit of the day. */
  const gasValuer = async ({ chain }: Ticket): Promise<(amount: bigint) => bigint> => {
    const native = nativeAssetOf(chain) ?? refused(['chain']);
    const prices = await deps.store.latestPrices([native]);
    const { gas: spent } = await signedToday();
    return (amountIn) => {
      const facts = { chain, sellAsset: native, buyAsset: native, amountIn, minOut: 0n };
      const value = swapValue(facts, prices, now());
      if (value === undefined) within(['unpriced']);
      if (spent + (value ?? 0n) > caps.gasPerDay) within(['gas-cap']);
      return value ?? 0n;
    };
  };

  const gas = async (request: TicketTransaction): Promise<SignedStep> => {
    const ticket = await ticketOf(request.ticketId);
    const valueOf = await gasValuer(ticket);
    let gasValue = 0n;
    const step = await phrase.withAccount(familyOf(ticket.chain), GAS_KEY_INDEX, (keys): Step => {
      const prepared = prepareTransfer(ticket, request.transaction, ticket.depositAddress, keys);
      const { amount, maxFee } = prepared;
      const slot = slotOf(prepared.nonce, request.transaction);
      allow(gasRefusals(ticket, { asset: movedAsset(ticket, prepared.token), amount, slot }));
      gasValue = valueOf(amount + maxFee);
      return { ...prepared.sign(), amount, slot };
    });
    return record(ticket, 'gas', step, gasValue);
  };

  const account = async (request: TicketTransaction): Promise<SignedStep> => {
    await requireReady();
    const ticket = await ticketOf(request.ticketId);
    const valueOf = await gasValuer(ticket);
    const signed = await tickets.signaturesOf(ticket.id);
    let gasValue = 0n;
    const step = await phrase.withAccount(familyOf(ticket.chain), GAS_KEY_INDEX, (keys): Step => {
      const opening = prepareSolanaAccountOpening(request.transaction, keys);
      const { owner, mint, maxFee } = opening;
      const slot = slotOf(undefined, request.transaction);
      allow(accountRefusals(ticket, { owner, mint, slot }, signed, now()));
      // The message does not say what the network asks for the account: the most it can is counted.
      gasValue = valueOf(MAX_ACCOUNT_RENT + maxFee);
      return { ...opening.sign(), amount: MAX_ACCOUNT_RENT, slot };
    });
    return record(ticket, 'account', step, gasValue);
  };

  const fund = async (request: TicketTransaction): Promise<SignedStep> => {
    await requireReady();
    const ticket = await ticketOf(request.ticketId);
    const { chain, sellAsset, buyAsset, sellAmount, minBuy } = ticket;
    const prices = await deps.store.latestPrices([sellAsset, buyAsset]);
    const valueOf = (asset: string, amount: bigint) => assetValue(asset, amount, prices.get(asset), now());
    const signed = await tickets.signaturesOf(ticket.id);
    const { funded } = await signedToday();
    let gasValue = 0n;
    const step = await phrase.withAccount(familyOf(chain), GAS_KEY_INDEX, (keys): Step => {
      // As the payees of a ticket are written.
      const wallet = familyOf(chain) === 'evm' ? evmKey(keys).address.toLowerCase() : solanaKey(keys).address;
      const prepared = prepareTransfer(ticket, request.transaction, ticket.depositAddress, keys);
      const { amount, maxFee } = prepared;
      const slot = slotOf(prepared.nonce, request.transaction);
      const moved = { asset: movedAsset(ticket, prepared.token), amount, slot };
      const [sold, bought] = [valueOf(sellAsset, sellAmount), valueOf(buyAsset, minBuy)];
      allow(fundRefusals(ticket, moved, signed, { wallet, sold, bought }));
      // Its fee is paid in the coin that is bought.
      gasValue = (sold ?? 0n) + (valueOf(buyAsset, maxFee) ?? 0n);
      if (funded + gasValue > caps.fundPerDay) within(['fund-cap']);
      return { ...prepared.sign(), amount, slot };
    });
    return record(ticket, 'fund', step, gasValue);
  };

  return {
    async status() {
      const stored = await tickets.readPhrase();
      const state = { paused: (stored?.pausedAt ?? null) !== null, limits: await limits() };
      if (!stored?.confirmedAt) return { ...state, phrase: stored ? 'unconfirmed' : 'none', gasWallet: null };
      return { ...state, phrase: 'confirmed', gasWallet: await gasWallet() };
    },

    async createPhrase() {
      const created = await phrase.create();
      if (!created) throw new PhraseExistsError('the phrase of the deposit addresses is confirmed and never replaced');
      return created;
    },

    confirmPhrase: (answers) => phrase.confirm(answers, now()),

    pause: () => tickets.setPaused(now()),
    resume: () => tickets.setPaused(null),
    open: (terms) => inTurn(() => open(terms)),
    swap: (request) => inTurn(() => swap(request)),
    approve: (request) => inTurn(() => approve(request)),
    deliver: (request) => inTurn(() => transfer(request, 'deliver', (t) => t.recipient, deliveryRefusals)),
    refund: (request) => inTurn(() => transfer(request, 'refund', (t) => t.refundTo, refundRefusals)),
    fee: (request) =>
      inTurn(async () => {
        await requireReady();
        return transfer(request, 'fee', (t) => t.feeTo, feeRefusals);
      }),
    gas: (request) => inTurn(() => gas(request)),
    account: (request) => inTurn(() => account(request)),
    fund: (request) => inTurn(() => fund(request)),
    repay: (request) => inTurn(() => toGasWallet(request, 'repay', repayRefusals)),
    sweep: (request) => inTurn(() => toGasWallet(request, 'sweep', sweepRefusals)),
  };
}

import { TransferRefusedError, type ArchTransaction, type VenueSignature } from '@defigents/core';
import { z } from 'zod';
import type { DepositSwapSigner, OwnDepositsStatus, SwapTicketTerms } from '../deposit-swaps/own-swap-signer.ts';
import {
  DestinationNotAllowedError,
  InvalidSecretError,
  MandateRefusedError,
  NotFoundError,
  OwnSwapsOffError,
  PlatformLimitError,
  SignerLockedError,
  SignerRefusedError,
  SignerSetupError,
  SignerUnavailableError,
  TooManyAttemptsError,
  TradingNotEnabledError,
  WalletPausedError,
  WalletStateError,
  WeakPassphraseError,
  WrongPassphraseError,
} from '../errors.ts';

/**
 * The API's side of the signer (ADR 0039, 0041): a thin client of its internal HTTP API. Phrases,
 * keys and passphrases cross it in request and answer bodies only; nothing here logs or keeps them.
 */

export type SignerState = 'uninitialized' | 'locked' | 'unlocked';

export interface WalletRef {
  tenantId: string;
  walletId: string;
}

export interface SignerAddresses {
  evm?: string | undefined;
  solana?: string | undefined;
}

/** What a transaction of the wallet on Arch's chain does (ADR 0060); amounts and counters in whole numbers. */
export type ArchTransactionTerms =
  | { kind: 'open-ausd-account' }
  /** From the trading account to the wallet on Arch; the exchange signs it, too. */
  | { kind: 'from-trading'; amount: string; sequence: string; operator: string }
  /** From the wallet on Arch to another network; null pays the wallet itself there. */
  | { kind: 'bridge-out'; amount: string; routeId: number; destination: string | null; nonce: string };

export interface SignedArchTransaction {
  transaction: ArchTransaction;
  /** Who is paid on the other network, as the signer wrote it; null for a step inside Arch. */
  recipient: string | null;
}

export interface SignerCreatedWallet {
  phrase: string;
  addresses: SignerAddresses;
  confirmPositions: number[];
}

export interface SignerImportedWallet {
  addresses: SignerAddresses;
  kind: 'mnemonic' | 'evm-key' | 'solana-key';
}

export interface ConfirmationAnswer {
  position: number;
  word: string;
}

/** A transfer for the signer to check and sign (Agents 2): the unsigned transaction and where it should go. */
export type SignTransferRequest = WalletRef & { transaction: string; destination: string } & (
    { family: 'eip155'; chainId: number } | { family: 'solana' }
  );

export interface SignedTransfer {
  /** `0x` hex (EVM) or base64 (Solana): the bytes to broadcast. */
  signed: string;
  /** Transaction hash (EVM) or signature (Solana). */
  hash: string;
  /** Who the transaction pays, as the signer read it. */
  recipient: string;
  /** Token contract or mint; null for the chain's coin. */
  token: string | null;
  amount: string;
}

/** A wallet on a venue (Agents 3-5); the signer refuses any network but the one it signs for. */
export interface VenueRef extends WalletRef {
  venue: string;
  network: 'mainnet' | 'testnet';
}

/** An account action as the signer signed it, to post to the venue unchanged. */
export interface SignedVenueAction {
  action: Record<string, unknown>;
  nonce: number;
  /** `r`, `s`, `v` on Hyperliquid; base58 on Pacifica; hex on Arch. */
  signature: VenueSignature;
  expiresAfter: number | null;
}

/** The trading keys an account has, where each change of them has a number (Arch): the earlier ones made here go. */
export interface VenueKeysNow {
  readonly nonce: number;
  readonly live: readonly string[];
}

/** A new trading key and what makes the venue accept it, to post in this order. */
export interface VenueApproval {
  agentAddress: string;
  /** The key signs nothing until `confirmVenueAgent`: only once the venue took every action. */
  pending: boolean;
  /** None where the wallet registers the key with a transaction of its own (`signVenueCall`). */
  actions: SignedVenueAction[];
}

/** A transaction with a venue, to broadcast. */
export interface SignedVenueTransaction {
  signed: string;
  hash: string;
  /** USDC base units, as the signer read the transaction; zero when it moves none. */
  amount: string;
}

export interface Signer {
  state(): Promise<SignerState>;
  initialize(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<void>;
  lock(): Promise<void>;
  /** Returns how many wallet keys were re-sealed. */
  changePassphrase(current: string, next: string): Promise<number>;
  createWallet(ref: WalletRef): Promise<SignerCreatedWallet>;
  confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean>;
  importWallet(ref: WalletRef, secret: string): Promise<SignerImportedWallet>;
  exportWallet(ref: WalletRef): Promise<string>;
  signTransfer(request: SignTransferRequest): Promise<SignedTransfer>;
  /** The active trading key's address on the venue; null when there is none yet. */
  venueTradingAddress(ref: VenueRef): Promise<string | null>;
  /** Makes a new trading key and signs its approval with the wallet's own key. */
  approveVenueAgent(ref: VenueRef, keys?: VenueKeysNow): Promise<VenueApproval>;
  /** The venue accepted a pending trading key: from now on it signs orders. */
  confirmVenueAgent(ref: VenueRef, address: string): Promise<void>;
  /** A withdrawal of `amount` USDC (a decimal) to the wallet itself. */
  signVenueWithdraw(ref: VenueRef, amount: string): Promise<SignedVenueAction>;
  /** `amount` USDC (a decimal) between the spot and the perp balances of the same account. */
  signVenueClassTransfer(ref: VenueRef, amount: string, toPerp: boolean): Promise<SignedVenueAction>;
  /** USDC to the venue's bridge (Hyperliquid) or program (Pacifica), built by the worker. */
  signVenueDeposit(ref: VenueRef, transaction: string): Promise<SignedVenueTransaction>;
  /**
   * A transaction of the wallet itself on a venue that takes no signed actions (Imperial): USDC back
   * to the wallet, or the key that may trade for it. Built by the worker, read again by the signer.
   */
  signVenueCall(ref: VenueRef, kind: 'withdraw' | 'trading-key', transaction: string): Promise<SignedVenueTransaction>;
  /** The wallet's account on Arch; undefined for a wallet without a recovery phrase. */
  archAddress(ref: WalletRef): Promise<string | undefined>;
  /** The sign-in of Arch's bridge, whose text the signer writes itself. */
  signArchAccess(ref: WalletRef, nonce: string, issuedAt: number): Promise<{ address: string; signature: string }>;
  /** A transaction on Arch's chain, written and signed by the signer; the block is good for a few seconds. */
  signArchTransaction(ref: WalletRef, blockhash: string, terms: ArchTransactionTerms): Promise<SignedArchTransaction>;
}

/** The signer answered something this client does not expect: a bug or a wrong token, never the user's fault. */
export class SignerRequestError extends Error {}

/** Without `SIGNER_URL` (development): every operation says the signer is unavailable. */
export const noSigner: Signer = {
  state: () => Promise.reject(notConfigured()),
  initialize: () => Promise.reject(notConfigured()),
  unlock: () => Promise.reject(notConfigured()),
  lock: () => Promise.reject(notConfigured()),
  changePassphrase: () => Promise.reject(notConfigured()),
  createWallet: () => Promise.reject(notConfigured()),
  confirmWallet: () => Promise.reject(notConfigured()),
  importWallet: () => Promise.reject(notConfigured()),
  exportWallet: () => Promise.reject(notConfigured()),
  signTransfer: () => Promise.reject(notConfigured()),
  venueTradingAddress: () => Promise.reject(notConfigured()),
  approveVenueAgent: () => Promise.reject(notConfigured()),
  confirmVenueAgent: () => Promise.reject(notConfigured()),
  signVenueWithdraw: () => Promise.reject(notConfigured()),
  signVenueClassTransfer: () => Promise.reject(notConfigured()),
  signVenueDeposit: () => Promise.reject(notConfigured()),
  signVenueCall: () => Promise.reject(notConfigured()),
  archAddress: () => Promise.reject(notConfigured()),
  signArchAccess: () => Promise.reject(notConfigured()),
  signArchTransaction: () => Promise.reject(notConfigured()),
};

function notConfigured(): SignerUnavailableError {
  return new SignerUnavailableError('The signer is not configured on this server');
}

const addresses = z.object({ evm: z.string().optional(), solana: z.string().optional() });
const dollars = z.string().regex(/^\d+(?:\.\d+)?$/);
const depositsStatus = z.object({
  phrase: z.enum(['none', 'unconfirmed', 'confirmed']),
  paused: z.boolean(),
  gasWallet: z.object({ evm: z.string().min(1), solana: z.string().min(1) }).nullable(),
  limits: z.object({
    perSwap: dollars,
    perDay: dollars,
    gasPerDay: dollars,
    fundPerDay: dollars,
    swappedToday: dollars,
    gasToday: dollars,
    fundedToday: dollars,
  }),
});
const newPhrase = z.object({
  phrase: z.string().min(1),
  confirmPositions: z.array(z.number().int().min(1).max(24)),
});
const okAnswer = z.object({ ok: z.literal(true) });
const errorAnswer = z.object({ error: z.object({ code: z.string(), message: z.string().max(300).optional() }) });
const signedTransfer = z.object({
  signed: z.string().min(1),
  hash: z.string().min(1),
  recipient: z.string().min(1),
  token: z.string().nullable(),
  amount: z.string().regex(/^\d+$/),
});

const hex64 = z.string().regex(/^0x[0-9a-f]{64}$/);
const signedVenueAction = z.object({
  action: z.record(z.string(), z.unknown()),
  nonce: z.number().int().positive(),
  signature: z.union([
    z.object({ r: hex64, s: hex64, v: z.number().int().min(27).max(28) }),
    z.string().regex(/^(?:[1-9A-HJ-NP-Za-km-z]{64,88}|[0-9a-f]{128})$/),
  ]),
  expiresAfter: z.number().int().positive().nullable(),
});
const signedVenueTransaction = z.object({
  signed: z.string().min(1),
  hash: z.string().min(1),
  amount: z.string().regex(/^\d+$/),
});
/** A trading key's address: EVM in lowercase, or Solana's base58. */
const keyAddress = z.string().regex(/^(?:0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44}|[0-9a-f]{64})$/);

const hex32 = z.string().regex(/^[0-9a-f]{64}$/);
const archSignature = z.string().regex(/^[0-9a-f]{128}$/);
const signedArchTransaction = z.object({
  transaction: z.object({
    version: z.literal(0),
    signatures: z.array(archSignature).length(1),
    message: z.object({
      header: z.object({
        num_required_signatures: z.number().int(),
        num_readonly_signed_accounts: z.number().int(),
        num_readonly_unsigned_accounts: z.number().int(),
      }),
      account_keys: z.array(hex32),
      recent_blockhash: hex32,
      instructions: z.array(
        z.object({ program_id_index: z.number().int(), accounts: z.array(z.number().int()), data: z.string() }),
      ),
    }),
  }),
  recipient: z.string().nullable(),
});

/** Platform operations derive Argon2id keys (about a second each) and may re-seal every wallet key. */
const PLATFORM_TIMEOUT_MS = 60_000;
const WALLET_TIMEOUT_MS = 10_000;
const STATUS_TIMEOUT_MS = 3_000;

const NOT_FOUND_CODES = new Set(['KEY_NOT_FOUND', 'WALLET_NOT_FOUND']);

/** The signer's refusals of a transfer (Agents 2); its messages are written for the user. */
function transferError(code: string, message: string | undefined): Error | undefined {
  switch (code) {
    case 'TX_REFUSED':
      return new TransferRefusedError(
        'rejected',
        `The signer refused this transaction: ${message ?? 'not a plain transfer'}`,
      );
    case 'DESTINATION_NOT_ALLOWED':
      return new DestinationNotAllowedError();
    case 'WALLET_PAUSED':
      return new WalletPausedError();
    default:
      return undefined;
  }
}

/** The signer's refusals of an action on a venue (Agents 3); its messages are written for the user. */
function venueError(code: string, message: string | undefined): Error | undefined {
  const reason = message ?? 'refused';
  switch (code) {
    case 'ACTION_REFUSED':
      return new SignerRefusedError(`The signer refused this action: ${reason}`);
    case 'MANDATE_REFUSED':
      return new MandateRefusedError(`The signer refused this order: ${reason}`);
    case 'PLATFORM_LIMIT':
      return new PlatformLimitError(`Over a limit of the platform: ${reason}`);
    case 'NO_TRADING_KEY':
      return new TradingNotEnabledError();
    default:
      return undefined;
  }
}

/** The signer's refusals about its deposit addresses (ADR 0063). */
function depositsError(code: string, message: string | undefined): Error | undefined {
  switch (code) {
    case 'DEPOSITS_NOT_READY':
      return new OwnSwapsOffError('The phrase of our deposit addresses is not confirmed yet');
    case 'DEPOSITS_PAUSED':
      return new OwnSwapsOffError();
    case 'PHRASE_EXISTS':
      return new WalletStateError('The phrase of our deposit addresses is confirmed, and never replaced');
    case 'TICKET_REFUSED':
      return new SignerRefusedError(`The signer refused this swap: ${message ?? 'refused'}`);
    default:
      return undefined;
  }
}

/** The signer's error code as the API's typed error; undefined when it is not the user's concern. */
function knownError(code: string, message?: string): Error | undefined {
  const refusal = transferError(code, message) ?? venueError(code, message) ?? depositsError(code, message);
  if (refusal) return refusal;
  switch (code) {
    case 'SIGNER_LOCKED':
      return new SignerLockedError();
    case 'ALREADY_INITIALIZED':
    case 'NOT_INITIALIZED':
      return new SignerSetupError(code);
    case 'WRONG_PASSPHRASE':
      return new WrongPassphraseError();
    case 'WEAK_PASSPHRASE':
      return new WeakPassphraseError();
    case 'TOO_MANY_ATTEMPTS':
      return new TooManyAttemptsError();
    case 'INVALID_SECRET':
      return new InvalidSecretError();
    case 'NOT_A_PHRASE':
      return new WalletStateError('This wallet has no recovery phrase to confirm');
    default:
      return NOT_FOUND_CODES.has(code) ? new NotFoundError('Wallet not found') : undefined;
  }
}

function answerError(status: number, payload: unknown): Error {
  const parsed = errorAnswer.safeParse(payload);
  const code = parsed.success ? parsed.data.error.code : 'UNKNOWN';
  const known = knownError(code, parsed.success ? parsed.data.error.message : undefined);
  if (known) return known;
  const detail = `signer answered ${String(status)} ${code}`;
  // The signer's own trouble (its database, a crash) is an outage; anything else is a bug here.
  return status >= 500 ? new SignerUnavailableError(undefined, { cause: detail }) : new SignerRequestError(detail);
}

export interface HttpSignerOptions {
  /** Base URL, e.g. `http://signer:3002`. */
  url: string;
  token: string;
  fetch?: typeof fetch;
}

/** Talks to the signer over its private network with the shared bearer token. */
export class HttpSigner implements Signer, DepositSwapSigner {
  readonly #base: URL;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: HttpSignerOptions) {
    this.#base = new URL(options.url);
    this.#token = options.token;
    this.#fetch = options.fetch ?? fetch;
  }

  async state(): Promise<SignerState> {
    const answer = await this.#call(
      '/status',
      undefined,
      STATUS_TIMEOUT_MS,
      z.object({ state: z.enum(['uninitialized', 'locked', 'unlocked']) }),
    );
    return answer.state;
  }

  async initialize(passphrase: string): Promise<void> {
    await this.#call('/platform/initialize', { passphrase }, PLATFORM_TIMEOUT_MS, okAnswer);
  }

  async unlock(passphrase: string): Promise<void> {
    await this.#call('/platform/unlock', { passphrase }, PLATFORM_TIMEOUT_MS, okAnswer);
  }

  async lock(): Promise<void> {
    await this.#call('/platform/lock', {}, WALLET_TIMEOUT_MS, okAnswer);
  }

  async changePassphrase(current: string, next: string): Promise<number> {
    const answer = await this.#call(
      '/platform/passphrase',
      { current, next },
      PLATFORM_TIMEOUT_MS,
      z.object({ rewrapped: z.number().int().nonnegative() }),
    );
    return answer.rewrapped;
  }

  createWallet(ref: WalletRef): Promise<SignerCreatedWallet> {
    return this.#call(
      '/wallets/create',
      ref,
      WALLET_TIMEOUT_MS,
      z.object({ phrase: z.string().min(1), addresses, confirmPositions: z.array(z.number().int().min(1).max(24)) }),
    );
  }

  async confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean> {
    const answer = await this.#call(
      '/wallets/confirm',
      { ...ref, answers },
      WALLET_TIMEOUT_MS,
      z.object({ confirmed: z.boolean() }),
    );
    return answer.confirmed;
  }

  importWallet(ref: WalletRef, secret: string): Promise<SignerImportedWallet> {
    return this.#call(
      '/wallets/import',
      { ...ref, secret },
      WALLET_TIMEOUT_MS,
      z.object({ addresses, kind: z.enum(['mnemonic', 'evm-key', 'solana-key']) }),
    );
  }

  async exportWallet(ref: WalletRef): Promise<string> {
    const answer = await this.#call('/wallets/export', ref, WALLET_TIMEOUT_MS, z.object({ secret: z.string().min(1) }));
    return answer.secret;
  }

  signTransfer(request: SignTransferRequest): Promise<SignedTransfer> {
    return this.#call('/sign/transfer', request, WALLET_TIMEOUT_MS, signedTransfer);
  }

  async venueTradingAddress(ref: VenueRef): Promise<string | null> {
    const answer = await this.#call(
      '/venues/agent-address',
      ref,
      STATUS_TIMEOUT_MS,
      z.object({ address: keyAddress.nullable() }),
    );
    return answer.address;
  }

  approveVenueAgent(ref: VenueRef, keys?: VenueKeysNow): Promise<VenueApproval> {
    return this.#call(
      '/venues/agent',
      { ...ref, ...(keys === undefined ? {} : { keys }) },
      WALLET_TIMEOUT_MS,
      z.object({ agentAddress: keyAddress, pending: z.boolean(), actions: z.array(signedVenueAction).max(30) }),
    );
  }

  async confirmVenueAgent(ref: VenueRef, address: string): Promise<void> {
    await this.#call('/venues/agent-confirm', { ...ref, address }, WALLET_TIMEOUT_MS, okAnswer);
  }

  signVenueWithdraw(ref: VenueRef, amount: string): Promise<SignedVenueAction> {
    return this.#call('/sign/venue-withdraw', { ...ref, amount }, WALLET_TIMEOUT_MS, signedVenueAction);
  }

  signVenueClassTransfer(ref: VenueRef, amount: string, toPerp: boolean): Promise<SignedVenueAction> {
    return this.#call('/sign/venue-class-transfer', { ...ref, amount, toPerp }, WALLET_TIMEOUT_MS, signedVenueAction);
  }

  signVenueDeposit(ref: VenueRef, transaction: string): Promise<SignedVenueTransaction> {
    return this.#call('/sign/venue-deposit', { ...ref, transaction }, WALLET_TIMEOUT_MS, signedVenueTransaction);
  }

  signVenueCall(ref: VenueRef, kind: 'withdraw' | 'trading-key', transaction: string): Promise<SignedVenueTransaction> {
    return this.#call('/sign/venue-call', { ...ref, kind, transaction }, WALLET_TIMEOUT_MS, signedVenueTransaction);
  }

  async archAddress(ref: WalletRef): Promise<string | undefined> {
    const answer = await this.#call(
      '/wallets/addresses',
      ref,
      WALLET_TIMEOUT_MS,
      z.object({ addresses: z.object({ arch: hex32.optional() }) }),
    );
    return answer.addresses.arch;
  }

  signArchAccess(ref: WalletRef, nonce: string, issuedAt: number): Promise<{ address: string; signature: string }> {
    return this.#call(
      '/sign/arch-access',
      { ...ref, nonce, issuedAt },
      WALLET_TIMEOUT_MS,
      z.object({ address: hex32, signature: archSignature }),
    );
  }

  signArchTransaction(ref: WalletRef, blockhash: string, terms: ArchTransactionTerms): Promise<SignedArchTransaction> {
    return this.#call(
      '/sign/arch-transaction',
      { ...ref, blockhash, ...terms },
      WALLET_TIMEOUT_MS,
      signedArchTransaction,
    );
  }

  depositsStatus(): Promise<OwnDepositsStatus> {
    return this.#call('/deposits/status', undefined, STATUS_TIMEOUT_MS, depositsStatus);
  }

  async openTicket(terms: SwapTicketTerms): Promise<string> {
    const body = { ...terms, expiresAt: terms.expiresAt.toISOString() };
    const answer = await this.#call(
      '/deposits/open',
      body,
      WALLET_TIMEOUT_MS,
      z.object({ address: z.string().min(32).max(64) }),
    );
    return answer.address;
  }

  createDepositPhrase(): Promise<{ phrase: string; confirmPositions: number[] }> {
    return this.#call('/deposits/phrase', {}, WALLET_TIMEOUT_MS, newPhrase);
  }

  async confirmDepositPhrase(answers: readonly ConfirmationAnswer[]): Promise<boolean> {
    const answer = await this.#call(
      '/deposits/phrase/confirm',
      { answers },
      WALLET_TIMEOUT_MS,
      z.object({ confirmed: z.boolean() }),
    );
    return answer.confirmed;
  }

  async pauseDeposits(): Promise<void> {
    await this.#call('/deposits/pause', {}, WALLET_TIMEOUT_MS, okAnswer);
  }

  async resumeDeposits(): Promise<void> {
    await this.#call('/deposits/resume', {}, WALLET_TIMEOUT_MS, okAnswer);
  }

  async #call<S extends z.ZodType>(
    path: string,
    body: object | undefined,
    timeoutMs: number,
    schema: S,
  ): Promise<z.infer<S>> {
    let response: Response;
    try {
      response = await this.#fetch(new URL(path, this.#base), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${this.#token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      // Connection refused, DNS, timeout: the error names the URL at most, never the body.
      throw new SignerUnavailableError(undefined, { cause: error });
    }
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw answerError(response.status, payload);
    const parsed = schema.safeParse(payload);
    // Never the payload in the error: it may hold a phrase.
    if (!parsed.success) throw new SignerRequestError(`unexpected answer from the signer on ${path}`);
    return parsed.data;
  }
}
